import { createBlankWorkspace } from "../src/engine/index.mjs";
import { invalidRequest, json } from "./http.mjs";
import { conflict, nextWorkspaceState, readWorkspaceAction } from "./team-workspace.mjs";

export const SINGLE_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

function actorLabel(actor) {
  if (actor == null || actor === "") return "Team member";
  if (typeof actor !== "string" || /[\u0000-\u001f\u007f]/.test(actor) || actor.trim().length > 80) {
    throw invalidRequest("The unverified attribution label must be no more than 80 characters.");
  }
  return actor.trim() || "Team member";
}

export async function handleSingleWorkspace(request, db, getDocumentMetadata) {
  const read = () => db.prepare("SELECT revision, state_json FROM single_workspace WHERE id = 1").first();
  const snapshot = (row) => ({
    deploymentMode: "single",
    revision: row?.revision ?? 0,
    workspace: row ? JSON.parse(row.state_json) : createBlankWorkspace(),
  });
  const current = snapshot(await read());
  if (request.method === "GET") return json(current);

  const { revision, action } = await readWorkspaceAction(request);
  if (revision !== current.revision) return conflict(current);
  const { next, state } = await nextWorkspaceState(current.workspace, action, { actor: actorLabel(action.actor) }, getDocumentMetadata);
  const result = revision === 0
    ? await db.prepare("INSERT INTO single_workspace (id, revision, state_json) VALUES (1, ?, ?) ON CONFLICT (id) DO NOTHING")
      .bind(next.revision, state).run()
    : await db.prepare("UPDATE single_workspace SET revision = ?, state_json = ? WHERE id = 1 AND revision = ?")
      .bind(next.revision, state, revision).run();
  if (result.meta.changes === 1) return json(snapshot({ revision: next.revision, state_json: state }));
  return conflict(snapshot(await read()));
}
