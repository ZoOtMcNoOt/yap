import type { Page } from "@playwright/test";
import {
  installKnowledgeJourneyBridge,
  launchEvidenceText,
} from "./knowledge-journey-bridge";

export const proposalReference = "d".repeat(64);

// Deterministic native projections exercise interaction, not inference or identity qualification.
export async function installProposalInspectionBridge(page: Page) {
  await installKnowledgeJourneyBridge(page, "pair");
  await page.addInitScript(
    ({ text, reference }) => {
      const host = globalThis as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (command: string, args?: any) => Promise<any>;
        };
        __recordingJourney: {
          emitNativeEvent: (event: string, payload: any) => void;
        };
      };
      const base = host.__TAURI_INTERNALS__.invoke;
      const emit = host.__recordingJourney.emitNativeEvent;
      let revision = "1";
      const decorate = (snapshot: any) => {
        revision = snapshot.authorityRevision;
        snapshot.capabilities.knowledgeConnections =
          snapshot.capabilities.librarianQueries;
        return snapshot;
      };
      host.__recordingJourney.emitNativeEvent = (event, payload) =>
        emit(
          event,
          event === "server-connection" ? decorate(payload) : payload,
        );
      const calls: Array<{ command: string; args: any }> = [];
      let mode = "success";
      let exportMode = "success";
      let exportResult: any = { status: "saved", path: "/review/connection-review.json", packageSha256: "c".repeat(64) };
      let saved = [
        { proposalId: reference, createdAtUtc: "2026-10-03T12:00:00.000000Z" },
        { proposalId: "f".repeat(64), createdAtUtc: "2026-10-02T09:30:00.000000Z" },
      ];
      const discarded = new Set<string>();
      let delayed = false;
      let delayedCancellation = false;
      let rejectCancellation: (() => void) | undefined;
      let release: (() => void) | undefined;
      Object.assign(globalThis, {
        __proposalInspection: {
          calls,
          async connectionState(state: string) {
            const snapshot = await base("server_connection_status");
            host.__recordingJourney.emitNativeEvent("server-connection", { ...snapshot, state });
          },
          exportMode(value: string) { exportMode = value; },
          exportResult(value: any) { exportResult = value; },
          saved(value: typeof saved) { saved = value; },
          mode(value: string) {
            mode = value;
          },
          delayCancellation() {
            delayedCancellation = true;
          },
          async rejectCancellation() {
            rejectCancellation?.();
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            );
          },
          delay() {
            delayed = true;
          },
          release() {
            release?.();
          },
        },
      });
      host.__TAURI_INTERNALS__.invoke = async (command, args) => {
        if (command === "export_connection_review_package") {
          calls.push({ command, args });
          const receipt = { authorityRevision: revision, proposalId: args.proposalId,
            generationSha256: args.generationSha256, result: exportResult };
          const finish = () => {
            if (exportMode !== "success") throw { code: exportMode };
            return receipt;
          };
          if (delayed) {
            delayed = false;
            return new Promise((resolve, reject) => {
              release = () => { try { resolve(finish()); } catch (error) { reject(error); } };
            });
          }
          return finish();
        }
        if (command === "knowledge_connections") {
          calls.push({ command, args });
          if (args.authorityRevision !== revision)
            throw { code: "identityChanged" };
          const action = args.request.action;
          if (mode === "lostDiscardReceipt" && action === "discard") {
            discarded.add(args.request.proposalId);
            mode = "success";
            if (delayed) {
              delayed = false;
              return new Promise((_, reject) => {
                release = () => reject({ code: "unavailable" });
              });
            }
            throw { code: "unavailable" };
          }
          if (mode !== "success") throw { code: mode };
          if (action === "proposal" && discarded.has(args.request.proposalId))
            throw { code: "notFound" };
          const source = (id: string, title: string, start: number) => ({
            node: {
              conceptId: id,
              title,
              type: "decision",
              sourcePath: `${id}.md`,
              sourceRevision: "reviewed-1",
              contentSha256: "b".repeat(64),
            },
            citation: {
              conceptId: id,
              sourceRevision: "reviewed-1",
              contentSha256: "b".repeat(64),
              charStart: start,
              charEnd: start + text.length,
            },
            text,
          });
          const receipt = action === "pending" ? {
            authorityRevision: revision,
            response: {
              kind: "pending", value: {
                schemaVersion: 1,
                proposals: saved.filter((item) => !discarded.has(item.proposalId)),
              }
            },
          } : action === "discard" ? {
            authorityRevision: revision,
            response: {
              kind: "discarded", value: {
                schemaVersion: 1, proposalId: args.request.proposalId,
                generationSha256: "a".repeat(64), status: "discarded",
              }
            },
          } : {
            authorityRevision: revision,
            response: {
              kind: "proposal",
              value: {
                schemaVersion: 1,
                proposalId: args.request.proposalId,
                status: "proposed",
                generationSha256: "a".repeat(64),
                permissionHash: "c".repeat(64),
                authorizationHash: "e".repeat(64),
                candidate: {
                  schemaVersion: 1,
                  sourceConceptId: "meetings/launch-review",
                  targetConceptId: "decisions/launch-approval",
                  relationshipType: "supports",
                  rationale:
                    "The reviewed meeting records the decision approving Friday’s launch.",
                },
                sources: [
                  source("decisions/launch-approval", "Launch approval", 60),
                  source("meetings/launch-review", "Launch review", 0),
                ],
              },
            },
          };
          if (action === "discard") discarded.add(args.request.proposalId);
          if (delayed) {
            delayed = false;
            return new Promise((resolve) => {
              release = () => {
                resolve(receipt);
              };
            });
          }
          return receipt;
        }
        if (command === "cancel_knowledge_connections") {
          calls.push({ command, args });
          // Keep the read unresolved until release, modeling late completion after cancellation.
          if (delayedCancellation) {
            delayedCancellation = false;
            return new Promise((_, reject) => {
              rejectCancellation = () =>
                reject(new Error("fixture late cancellation failure"));
            });
          }
          return;
        }
        const result = await base(command, args);
        if (
          command === "server_connection_status" ||
          command === "refresh_server_connection"
        )
          return decorate(result);
        if (
          command === "curator_proposal_status" &&
          result.status === "proposed"
        )
          return { ...result, proposalId: reference };
        return result;
      };
    },
    { text: launchEvidenceText, reference: proposalReference },
  );
}
