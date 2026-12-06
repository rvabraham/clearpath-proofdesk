import { applyAction, createBlankWorkspace } from "../src/engine/index.mjs";
import { ApiError, invalidRequest, json, readJson } from "./http.mjs";

const actionRoles = {
  "create-source": ["submitter", "admin"],
  "add-evidence": ["submitter", "admin"],
  "create-campaign": ["submitter", "admin"],
  "submit-revision": ["submitter", "admin"],
  "annotate-claim": ["reviewer", "admin"],
  "request-changes": ["reviewer", "admin"],
  approve: ["reviewer", "admin"],
};
const allRoles = ["submitter", "reviewer", "admin"];
const documentPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const checksumPattern = /^[a-f0-9]{64}$/;
const stateLimit = 768 * 1024;
const encoder = new TextEncoder();

function forbidden() {
  return new ApiError(403, "forbidden", "Your team role cannot perform this action.");
}

function workspaceSnapshot(row, member) {
  return {
    revision: row.revision,
    workspace: JSON.parse(row.state_json),
    team: { id: member.teamId, role: member.role },
  };
}

export function conflict(snapshot) {
  return json({
    error: { code: "revision_conflict", message: "The workspace changed. Review the latest version and retry." },
    ...snapshot,
  }, 409);
}

async function checkDocuments(action, getDocumentMetadata) {
  const createsVersion = action.type === "create-campaign" || action.type === "submit-revision";
  const sources = action.type === "create-source" || action.type === "add-evidence"
    ? [action.evidence]
    : createsVersion && Array.isArray(action.sources) ? action.sources : [];
  if (sources.length > 3) throw invalidRequest("Provide at most three sources.");
  const references = sources.filter((source) => source?.documentId != null || source?.checksum != null);
  if (createsVersion && action.content?.creativeDocument != null) references.push(action.content.creativeDocument);
  for (const { documentId, checksum } of references) {
    if (typeof documentId !== "string" || !documentPattern.test(documentId)
      || typeof checksum !== "string" || !checksumPattern.test(checksum)) {
      throw invalidRequest("Provide the document ID and original SHA-256 checksum.");
    }
    if (!getDocumentMetadata) throw new ApiError(503, "documents_unavailable", "Original document storage is unavailable.");
    const stored = await getDocumentMetadata(documentId);
    if (!stored || stored.sha256 !== checksum) {
      throw new ApiError(422, "invalid_document", "The original does not match a document in this workspace.");
    }
  }
}

export async function readWorkspaceAction(request) {
  const { revision, action } = await readJson(request);
  if (!Number.isSafeInteger(revision) || revision < 0 || action === null || typeof action !== "object"
    || Array.isArray(action) || typeof action.type !== "string") {
    throw invalidRequest("Send the workspace revision and one action.");
  }
  if (!Object.hasOwn(actionRoles, action.type)) throw invalidRequest("Unknown workspace action.");
  return { revision, action };
}

export async function nextWorkspaceState(workspace, action, { actor, actorId }, getDocumentMetadata) {
  await checkDocuments(action, getDocumentMetadata);
  const next = applyAction(workspace, { ...action, actor }, { now: new Date().toISOString(), actorId });
  if (next.revision !== workspace.revision + 1) throw new Error("Invalid engine revision");
  const state = JSON.stringify(next);
  if (encoder.encode(state).byteLength > stateLimit) {
    throw new ApiError(422, "workspace_full", "This workspace has reached its storage limit.");
  }
  return { next, state };
}

export async function handleTeamWorkspace(request, db, member, {
  requireTeamMember, membershipPredicate, membershipParams, getDocumentMetadata,
}) {
  if (!allRoles.includes(member.role)) throw forbidden();
  // The membership predicate also checks session validity and revocation at each D1 write.
  const byId = () => db.prepare("SELECT revision, state_json FROM team_workspaces WHERE team_id = ?")
    .bind(member.teamId).first();
  const initial = createBlankWorkspace();
  const current = async () => workspaceSnapshot(await byId() ?? {
    revision: initial.revision, state_json: JSON.stringify(initial),
  }, member);
  if (request.method === "GET") return json(await current());

  const { revision, action } = await readWorkspaceAction(request);
  const roles = actionRoles[action.type];
  if (!roles.includes(member.role)) throw forbidden();
  const persisted = await byId();
  const snapshot = persisted ? workspaceSnapshot(persisted, member) : { workspace: initial, revision: initial.revision };
  if (revision !== snapshot.revision) return conflict(persisted ? snapshot : await current());

  const { next, state } = await nextWorkspaceState(snapshot.workspace, action, {
    actor: member.displayName, actorId: member.userId,
  }, (id) => getDocumentMetadata({ DB: db }, member.teamId, id));
  const params = membershipParams(member, roles);
  const predicate = membershipPredicate;
  const result = persisted
    ? await db.prepare("UPDATE team_workspaces SET revision = ?, state_json = ? WHERE team_id = ? AND revision = ? AND " + predicate)
      .bind(next.revision, state, member.teamId, revision, ...params).run()
    : await db.prepare("INSERT INTO team_workspaces (team_id, revision, state_json) "
      + "SELECT ?, ?, ? WHERE " + predicate + " ON CONFLICT (team_id) DO NOTHING")
      .bind(member.teamId, next.revision, state, ...params).run();
  if (result.meta.changes === 1) return json(workspaceSnapshot({ revision: next.revision, state_json: state }, member));

  const refreshed = await requireTeamMember(request, db, member.teamId);
  if (!roles.includes(refreshed.role)) throw forbidden();
  return conflict(workspaceSnapshot(await byId() ?? { revision: initial.revision, state_json: JSON.stringify(initial) }, refreshed));
}
