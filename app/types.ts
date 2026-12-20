export type Scenario = {
  temp: number;
  hold: number;
  site: number;
  extra: number;
  down: number;
};
export type Site = {
  code: number;
  capacity: number;
  known: boolean;
  hasVulnerabilityReport: boolean;
  reported: string | null;
  name: string;
  district: string;
  blocked: string | null;
  request?: {
    reference: string;
    target: number;
    time: string;
    operator: string;
  } | null;
  held?: boolean;
  corrected: boolean;
  lat: number | null;
  lng: number | null;
  people: number;
  vulnerable: number;
  demand: number;
  need: number;
  allocated: number;
  score: number;
  priority: string;
};
export type Route = {
  name: string;
  owner?: string | null;
  completed: number[];
  order: number[];
  arrivals?: number[];
  loads: number[];
  capacity: number;
  total: number;
  km: number;
  minutes: number;
  line: [number, number][];
  done: boolean;
};
export type Plan = {
  issue: string | null;
  signature: string;
  sites: Site[];
  routes: Route[];
  scenario: Scenario;
  need: number;
  total: number;
  version?: number;
};
export type Snapshot = {
  confirmed: boolean;
  depot: [number, number] | null;
  depotName: string;
  vehicles: { name: string; capacity: number; available: boolean }[];
  stock: number;
  version: number;
  delivered: number[];
  plan: Plan;
  active: boolean;
  scenario: Scenario;
  ai: boolean;
  local: boolean;
  reports?: Record<
    number,
    { people: number; vulnerable: number; time: string }
  >;
  log: {
    time: string;
    msg: string;
    delta: number;
    stock: number;
    role: string;
    operator: string;
  }[];
};
