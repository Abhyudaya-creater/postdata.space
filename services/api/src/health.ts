export type HealthStatus = {
  status: "ok";
  service: "postdata-api";
  version: string;
};

export function health(version = "0.1.0"): HealthStatus {
  return { status: "ok", service: "postdata-api", version };
}