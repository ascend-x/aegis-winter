const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Template, Match } = require("aws-cdk-lib/assertions");
const { App } = require("aws-cdk-lib");
const { WinterStack } = require("./stack.cjs");
const stack = new WinterStack(
  new App({ context: { "aws:cdk:asset-staging": false } }),
  "Verify",
);
const t = Template.fromStack(stack);
test("private services scale over two zones", () => {
  t.resourceCountIs("AWS::EC2::NatGateway", 2);
  t.hasResourceProperties("AWS::ECS::Service", {
    DesiredCount: 2,
    NetworkConfiguration: {
      AwsvpcConfiguration: { AssignPublicIp: "DISABLED" },
    },
    DeploymentConfiguration: {
      DeploymentCircuitBreaker: { Enable: true, Rollback: true },
    },
  });
  t.hasResourceProperties("AWS::ApplicationAutoScaling::ScalableTarget", {
    MinCapacity: 2,
    MaxCapacity: 12,
  });
  t.resourceCountIs("AWS::ApplicationAutoScaling::ScalingPolicy", 2);
  t.hasResourceProperties("AWS::ElasticLoadBalancingV2::TargetGroup", {
    HealthCheckPath: "/_task/ready",
  });
  t.resourceCountIs("AWS::WAFv2::WebACLAssociation", 1);
});
test("shared cache is encrypted and operator secrets stay outside the task definition", () => {
  t.hasResourceProperties("AWS::ElastiCache::ReplicationGroup", {
    Engine: "valkey",
    TransitEncryptionEnabled: true,
    AtRestEncryptionEnabled: true,
    AutomaticFailoverEnabled: true,
    MultiAZEnabled: true,
  });
  const containers = Object.values(
    t.findResources("AWS::ECS::TaskDefinition"),
  )[0].Properties.ContainerDefinitions;
  const api = containers.find((c) => c.Name === "Api");
  assert.deepEqual(api.Secrets.map((x) => x.Name).sort(), [
    "AEGIS_CACHE_PASSWORD",
    "AEGIS_OPERATORS",
  ]);
  assert.ok(!api.Environment.some((e) => /PASSWORD|OPERATORS/.test(e.Name)));
  assert.ok(!JSON.stringify(t.toJSON()).includes("bedrock:InvokeModel"));
});
test("inventory survives replacement and stream failures have a destination", () => {
  t.hasResource("AWS::DynamoDB::Table", {
    DeletionPolicy: "Retain",
    Properties: {
      DeletionProtectionEnabled: true,
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      StreamSpecification: { StreamViewType: "NEW_IMAGE" },
    },
  });
  t.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
    FunctionResponseTypes: ["ReportBatchItemFailures"],
    MaximumRetryAttempts: 5,
    DestinationConfig: { OnFailure: { Destination: Match.anyValue() } },
  });
  t.hasResourceProperties("AWS::S3::Bucket", {
    VersioningConfiguration: { Status: "Enabled" },
    PublicAccessBlockConfiguration: {
      BlockPublicPolicy: true,
      BlockPublicAcls: true,
    },
  });
  t.resourceCountIs("AWS::CloudWatch::Alarm", 4);
});
