import { defineRailway, github, project, service } from "railway/iac";

export default defineRailway(() => {
  const web = service("web", {
    source: github("zorino96/gituas"),
    build: "npm run build",
    start: "npx next start -H 0.0.0.0 -p ${PORT:-3000}",
    healthcheck: "/api/auth/providers",
    healthcheckTimeout: 120,
    replicas: { "us-east4-eqdc4a": 1 },
  });

  return project("gituas", {
    resources: [web],
  });
});
