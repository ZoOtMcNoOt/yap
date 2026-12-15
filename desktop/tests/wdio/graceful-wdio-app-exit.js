import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

async function findWdioAppProcessId(browserInstance) {
  const processId = await browserInstance.tauri.execute(({ core }) =>
    core.invoke("wdio_process_id"));
  if (!Number.isSafeInteger(processId) || processId <= 0 || !isProcessAlive(processId)) {
    throw new Error("The connected WDIO app did not report a live process.");
  }
  return processId;
}

function isProcessAlive(processId) {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

async function waitForProcessExit(processId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessAlive(processId)) return;
    await delay(50);
  }
  throw new Error(
    `Production tray quit left WDIO app process ${processId} alive after ${timeoutMs}ms.`,
  );
}

export async function gracefullyExitWdioApp(
  browserInstance = globalThis.browser,
  { timeoutMs = 10_000 } = {},
) {
  const processId = await findWdioAppProcessId(browserInstance);
  let bridgeClosedDuringQuit = false;
  try {
    await browserInstance.tauri.execute(({ core }) => {
      void core.invoke("wdio_dispatch_tray_action", { action: "quit" })
        .catch(() => undefined);
      return true;
    });
  } catch (error) {
    bridgeClosedDuringQuit = true;
    console.info(`WDIO bridge closed during production tray quit: ${String(error)}`);
  }

  await waitForProcessExit(processId, timeoutMs);
  browserInstance.sessionId = undefined;
  return { bridgeClosedDuringQuit, processId };
}
