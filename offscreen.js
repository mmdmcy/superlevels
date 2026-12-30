const captures = new Map();
const captureGenerations = new Map();

function bumpGeneration(tabId) {
  const next = (captureGenerations.get(tabId) || 0) + 1;
  captureGenerations.set(tabId, next);
  return next;
}

function normalizedGain(percent) {
  return Math.max(1, Math.min(5, (Number(percent) || 100) / 100));
}

function captureResponse(tabId, capture) {
  return {
    supported: true,
    active: Boolean(capture),
    tabId,
    percent: capture?.percent || 100,
  };
}

function isExtensionSender(sender) {
  if (!sender || typeof sender !== "object") return false;
  if (sender.tab) return false;
  if (
    typeof chrome !== "undefined" &&
    chrome.runtime?.id &&
    sender.id &&
    sender.id !== chrome.runtime.id
  ) {
    return false;
  }
  if (sender.url) {
    if (typeof chrome !== "undefined" && typeof chrome.runtime?.getURL === "function") {
      return String(sender.url).startsWith(chrome.runtime.getURL(""));
    }
    return /^(?:chrome|moz)-extension:\/\//i.test(String(sender.url));
  }
  if (typeof chrome !== "undefined" && chrome.runtime?.id) {
    return sender.id === chrome.runtime.id;
  }
  return false;
}

function stopStreamTracks(stream) {
  for (const track of stream?.getTracks?.() || []) {
    try { track.stop(); } catch {}
  }
}

function stopCapture(tabId) {
  bumpGeneration(tabId);
  const capture = captures.get(tabId);
  if (!capture) return captureResponse(tabId, null);

  captures.delete(tabId);
  stopStreamTracks(capture.stream);
  capture.source.disconnect();
  capture.gain.disconnect();
  capture.context.close().catch(() => {});
  return captureResponse(tabId, null);
}

async function startCapture(tabId, streamId, percent) {
  stopCapture(tabId);
  const gen = captureGenerations.get(tabId);

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  if (captureGenerations.get(tabId) !== gen) {
    stopStreamTracks(stream);
    return captureResponse(tabId, captures.get(tabId));
  }

  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  const gain = context.createGain();
  const capture = { context, source, gain, stream, percent };

  gain.gain.setValueAtTime(normalizedGain(percent), context.currentTime);
  source.connect(gain);
  gain.connect(context.destination);
  captures.set(tabId, capture);

  for (const track of stream.getTracks()) {
    track.addEventListener("ended", () => {
      if (captures.get(tabId) === capture) stopCapture(tabId);
    }, { once: true });
  }

  await context.resume();
  if (captureGenerations.get(tabId) !== gen) {
    if (captures.get(tabId) === capture) {
      captures.delete(tabId);
      stopStreamTracks(stream);
      source.disconnect();
      gain.disconnect();
      context.close().catch(() => {});
    }
    return captureResponse(tabId, captures.get(tabId));
  }
  return captureResponse(tabId, capture);
}

function setCaptureGain(tabId, percent) {
  const capture = captures.get(tabId);
  if (!capture) return captureResponse(tabId, null);

  capture.percent = percent;
  capture.gain.gain.setTargetAtTime(
    normalizedGain(percent),
    capture.context.currentTime,
    0.015,
  );
  capture.context.resume().catch(() => {});
  return captureResponse(tabId, capture);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || msg.target !== "superlevels-offscreen") return undefined;
  if (!isExtensionSender(sender)) return undefined;
  if (!Number.isInteger(msg.tabId)) return undefined;

  if (msg.type === "volume_capture_query") {
    sendResponse(captureResponse(msg.tabId, captures.get(msg.tabId)));
    return undefined;
  }
  if (msg.type === "volume_capture_gain") {
    if (!Number.isFinite(Number(msg.percent))) return undefined;
    sendResponse(setCaptureGain(msg.tabId, msg.percent));
    return undefined;
  }
  if (msg.type === "volume_capture_stop") {
    sendResponse(stopCapture(msg.tabId));
    return undefined;
  }
  if (msg.type === "volume_capture_start") {
    if (typeof msg.streamId !== "string" || !msg.streamId || !Number.isFinite(Number(msg.percent))) {
      sendResponse({
        supported: true,
        active: false,
        error: "Invalid capture request.",
      });
      return undefined;
    }
    startCapture(msg.tabId, msg.streamId, msg.percent)
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          supported: true,
          active: false,
          error: err?.message || "Could not process captured tab audio.",
        });
      });
    return true;
  }

  return undefined;
});
