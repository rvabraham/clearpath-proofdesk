import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createDemoWorkspace } from "../src/engine/index.mjs";

export const teamA = "11111111-0000-4000-8000-000000000001";
export const teamB = "11111111-0000-4000-8000-000000000002";
export const sampleGrant = "a".repeat(64);
export const legacySession = "b".repeat(64);
export const accounts = ["submitter", "reviewer", "outsider", "admin"].map((role, i) => ({
  role, id: "22222222-0000-4000-8000-00000000000" + (i + 1), token: String(i + 1).repeat(64),
  label: "Fixture " + role,
}));

const hash = (value) => createHash("sha256").update(value).digest("hex");
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";

// Never apply this fixture to a shared or remote database.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const time = Date.now();
  for (const [id, name] of [[teamA, "Fixture One"], [teamB, "Fixture Two"]]) {
    console.log(`INSERT INTO auth_teams VALUES ('${id}', '${name}', ${time});`);
  }
  for (const { id, label, role, token } of accounts) {
    const team = role === "outsider" ? teamB : teamA;
    console.log(`INSERT INTO auth_accounts VALUES ('${id}', '${label}', ${time});`);
    console.log(`INSERT INTO auth_memberships (team_id, user_id, role) VALUES ('${team}', '${id}', '${role === "outsider" ? "submitter" : role}');`);
    console.log(`INSERT INTO auth_sessions VALUES ('${hash(token)}', '${id}', ${time}, ${time + 3_600_000});`);
  }
  const workspace = { ...createDemoWorkspace(), revision: 3 };
  delete workspace.mode;
  console.log(`INSERT INTO demo_workspaces VALUES ('legacy-fixture', 3, ${literal(JSON.stringify(workspace))}, ${time + 3_600_000}, '${hash(sampleGrant)}');`);
  console.log(`INSERT INTO demo_sessions VALUES ('${hash(legacySession)}', 'legacy-fixture');`);
}
