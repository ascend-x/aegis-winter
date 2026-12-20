const path = require("node:path");
const cdk = require("aws-cdk-lib");
const {
  aws_ec2: ec2,
  aws_ecs: ecs,
  aws_elasticache: cache,
  aws_dynamodb: ddb,
  aws_iam: iam,
  aws_elasticloadbalancingv2: elb,
  aws_secretsmanager: sm,
  aws_certificatemanager: acm,
  aws_s3: s3,
  aws_lambda: lambda,
  aws_lambda_event_sources: events,
  aws_sqs: sqs,
  aws_cloudwatch: cw,
  aws_cloudwatch_actions: actions,
  aws_sns: sns,
  aws_logs: logs,
  aws_wafv2: waf,
} = cdk;

class WinterStack extends cdk.Stack {
  constructor(app, id, props = {}) {
    super(app, id, props);
    const parameter = (name, description, allowedPattern) =>
      new cdk.CfnParameter(this, name, {
        type: "String",
        description,
        allowedPattern,
      }).valueAsString;
    const host = parameter(
      "DomainName",
      "Public DNS name covered by the certificate",
      "[a-z0-9][a-z0-9.-]+",
    );
    const cert = parameter(
      "CertificateArn",
      "Regional ACM certificate ARN",
      "arn:aws:acm:.*:certificate/.*",
    );
    const operatorArn = parameter(
      "OperatorsArn",
      "Complete ARN of the operators JSON secret",
      "arn:aws:secretsmanager:.*:secret:.+",
    );
    const operators = sm.Secret.fromSecretCompleteArn(
      this,
      "OperatorKeys",
      operatorArn,
    );
    const vpc = new ec2.Vpc(this, "Network", {
      ipAddresses: ec2.IpAddresses.cidr("10.90.0.0/16"),
      maxAzs: 2,
      natGateways: 2,
      subnetConfiguration: [
        { name: "edge", subnetType: ec2.SubnetType.PUBLIC },
        { name: "service", subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        { name: "data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      ],
      gatewayEndpoints: {
        Dynamo: { service: ec2.GatewayVpcEndpointAwsService.DYNAMODB },
        S3: { service: ec2.GatewayVpcEndpointAwsService.S3 },
      },
    });
    const tasks = new ec2.SecurityGroup(this, "Tasks", { vpc });
    const cacheGroup = new ec2.SecurityGroup(this, "CacheAccess", {
      vpc,
      allowAllOutbound: false,
    });
    cacheGroup.addIngressRule(tasks, ec2.Port.tcp(6379));
    const subnets = new cache.CfnSubnetGroup(this, "CacheSubnets", {
      description: "Private data tier",
      subnetIds: vpc.isolatedSubnets.map((s) => s.subnetId),
    });
    const password = new sm.Secret(this, "CacheToken", {
      generateSecretString: { excludePunctuation: true, passwordLength: 48 },
    });
    const shared = new cache.CfnReplicationGroup(this, "Sessions", {
      replicationGroupDescription: "Aegis Winter sessions and event delivery",
      engine: "valkey",
      engineVersion: "8.0",
      cacheNodeType: "cache.t4g.small",
      numCacheClusters: 2,
      multiAzEnabled: true,
      automaticFailoverEnabled: true,
      transitEncryptionEnabled: true,
      atRestEncryptionEnabled: true,
      authToken: password.secretValue.unsafeUnwrap(),
      cacheSubnetGroupName: subnets.ref,
      securityGroupIds: [cacheGroup.securityGroupId],
    });
    const table = new ddb.Table(this, "Operations", {
      partitionKey: { name: "pk", type: ddb.AttributeType.STRING },
      billingMode: ddb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      stream: ddb.StreamViewType.NEW_IMAGE,
    });
    const bucket = new s3.Bucket(this, "Audit", {
      versioned: true,
      enforceSSL: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    const dlq = new sqs.Queue(this, "ArchiveFailures", {
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: cdk.Duration.days(14),
    });
    const log = (name) =>
      new logs.LogGroup(this, name, {
        retention: logs.RetentionDays.ONE_MONTH,
      });
    const archive = new lambda.Function(this, "Archive", {
      runtime: lambda.Runtime.PYTHON_3_12,
      handler: "handler.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "archive"), {
        exclude: ["__pycache__"],
      }),
      timeout: cdk.Duration.seconds(60),
      memorySize: 512,
      logGroup: log("ArchiveLog"),
      environment: { ARCHIVE_BUCKET: bucket.bucketName },
    });
    archive.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["s3:PutObject"],
        resources: [bucket.arnForObjects("audit/delhi/*")],
      }),
    );
    archive.addEventSource(
      new events.DynamoEventSource(table, {
        startingPosition: lambda.StartingPosition.TRIM_HORIZON,
        batchSize: 20,
        retryAttempts: 5,
        bisectBatchOnError: true,
        reportBatchItemFailures: true,
        onFailure: new events.SqsDlq(dlq),
        filters: [
          lambda.FilterCriteria.filter({
            eventName: ["INSERT"],
            dynamodb: { Keys: { pk: { S: [{ prefix: "Delhi#event#" }] } } },
          }),
        ],
      }),
    );
    const cluster = new ecs.Cluster(this, "Cluster", {
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENHANCED,
    });
    const task = new ecs.FargateTaskDefinition(this, "Task", {
      cpu: 2048,
      memoryLimitMiB: 6144,
    });
    const image = (name) =>
      ecs.ContainerImage.fromAsset(
        path.resolve(__dirname, "build/current", name),
        { platform: cdk.aws_ecr_assets.Platform.LINUX_AMD64 },
      );
    const appLogs = log("ServiceLog");
    const logging = (streamPrefix) =>
      ecs.LogDrivers.awsLogs({ streamPrefix, logGroup: appLogs });
    const router = task.addContainer("Roads", {
      image: image("router"),
      logging: logging("roads"),
      essential: true,
      memoryLimitMiB: 1536,
    });
    const api = task.addContainer("Api", {
      image: image("app"),
      logging: logging("api"),
      essential: true,
      portMappings: [{ containerPort: 8000 }],
      environment: {
        AEGIS_ENV: "production",
        AEGIS_HOST: host,
        AEGIS_TABLE: table.tableName,
        AEGIS_CACHE_HOST: shared.attrPrimaryEndPointAddress,
        AEGIS_AI_SLOTS: "4",
        AEGIS_ROUTER: "http://127.0.0.1:5011",
      },
      secrets: {
        AEGIS_OPERATORS: ecs.Secret.fromSecretsManager(operators),
        AEGIS_CACHE_PASSWORD: ecs.Secret.fromSecretsManager(password),
      },
    });
    api.addContainerDependencies({
      container: router,
      condition: ecs.ContainerDependencyCondition.START,
    });
    task.addToTaskRolePolicy(
      new iam.PolicyStatement({
        resources: [table.tableArn],
        actions: ["dynamodb:GetItem", "dynamodb:PutItem"],
      }),
    );
    const model = this.node.tryGetContext("bedrockModel");
    if (model) {
      if (!/^[a-z0-9][a-z0-9.:-]+$/.test(model))
        throw Error("Expected a regional foundation model ID");
      api.addEnvironment("BEDROCK_MODEL", model);
      task.addToTaskRolePolicy(
        new iam.PolicyStatement({
          actions: [
            "bedrock:InvokeModel",
            "bedrock:InvokeModelWithResponseStream",
          ],
          resources: [
            this.formatArn({
              service: "bedrock",
              account: "",
              resource: "foundation-model",
              resourceName: model,
            }),
          ],
        }),
      );
    }
    const svc = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: task,
      desiredCount: 2,
      assignPublicIp: false,
      securityGroups: [tasks],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: cdk.Duration.seconds(120),
    });
    const alb = new elb.ApplicationLoadBalancer(this, "Edge", {
      vpc,
      internetFacing: true,
      dropInvalidHeaderFields: true,
      idleTimeout: cdk.Duration.seconds(120),
    });
    const listener = alb.addListener("TLS", {
      port: 443,
      certificates: [
        acm.Certificate.fromCertificateArn(this, "Certificate", cert),
      ],
      sslPolicy: elb.SslPolicy.RECOMMENDED_TLS,
    });
    alb.addRedirect({ sourcePort: 80, targetPort: 443 });
    const tg = listener.addTargets("Web", {
      port: 8000,
      protocol: elb.ApplicationProtocol.HTTP,
      targets: [
        svc.loadBalancerTarget({ containerName: "Api", containerPort: 8000 }),
      ],
      deregistrationDelay: cdk.Duration.seconds(30),
      healthCheck: {
        path: "/_task/ready",
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(10),
        healthyThresholdCount: 2,
      },
    });
    const scaling = svc.autoScaleTaskCount({ minCapacity: 2, maxCapacity: 12 });
    scaling.scaleOnCpuUtilization("CPU", {
      targetUtilizationPercent: 55,
      scaleOutCooldown: cdk.Duration.seconds(60),
      scaleInCooldown: cdk.Duration.minutes(5),
    });
    scaling.scaleOnRequestCount("Traffic", {
      targetGroup: tg,
      requestsPerTarget: 900,
      scaleInCooldown: cdk.Duration.minutes(5),
    });
    const visibility = (metricName) => ({
      cloudWatchMetricsEnabled: true,
      metricName,
      sampledRequestsEnabled: false,
    });
    const firewall = new waf.CfnWebACL(this, "RateProtection", {
      defaultAction: { allow: {} },
      scope: "REGIONAL",
      visibilityConfig: visibility("AegisWeb"),
      rules: [
        {
          name: "PerIP",
          priority: 1,
          action: { block: {} },
          statement: {
            rateBasedStatement: {
              limit: 3000,
              aggregateKeyType: "IP",
              evaluationWindowSec: 300,
            },
          },
          visibilityConfig: visibility("AegisRate"),
        },
      ],
    });
    new waf.CfnWebACLAssociation(this, "AttachProtection", {
      resourceArn: alb.loadBalancerArn,
      webAclArn: firewall.attrArn,
    });
    const alerts = new sns.Topic(this, "Alerts", { enforceSSL: true });
    const alarm = (name, metric, threshold, periods = 1) =>
      new cw.Alarm(this, name, {
        metric,
        threshold,
        evaluationPeriods: periods,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new actions.SnsAction(alerts));
    alarm("FailedArchival", dlq.metricApproximateNumberOfMessagesVisible(), 1);
    alarm(
      "UnhealthyTasks",
      tg.metrics.unhealthyHostCount({ statistic: "Maximum" }),
      1,
      2,
    );
    alarm(
      "ArchiveLag",
      archive.metric("IteratorAge", { statistic: "Maximum" }),
      60000,
    );
    alarm(
      "ServerErrors",
      tg.metrics.httpCodeTarget(elb.HttpCodeTarget.TARGET_5XX_COUNT),
      5,
    );
    for (const [name, value] of Object.entries({
      LoadBalancer: alb.loadBalancerDnsName,
      OperationsTable: table.tableName,
      AuditBucket: bucket.bucketName,
      AlarmTopic: alerts.topicArn,
    }))
      new cdk.CfnOutput(this, name, { value });
  }
}
module.exports = { WinterStack };
if (require.main === module) {
  const app = new cdk.App();
  new WinterStack(app, "AegisWinter");
  app.synth();
}
