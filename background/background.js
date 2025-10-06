let cachedPdf = null; // cache PDF for reuse

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.action) {
    sendResponse({ ok: false, error: "invalid_message" });
    return;
  }

  // ----------------------------
  // STEP 1: DETECTION
  // ----------------------------
  if (message.action === "DETECT_PDF_IN_TAB") {
    (async () => {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tabs || tabs.length === 0) {
          sendResponse({ found: false, error: "no_active_tab" });
          return;
        }
        const tab = tabs[0];

        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            try {
              const url = location.href || "";
              const res = {
                found: false,
                detectionType: null,
                src: null,
                filename: null,
                message: null
              };

              if (/\.pdf(\?|#|$)/i.test(url)) {
                res.found = true;
                res.detectionType = "direct_url";
                res.src = url;
                const m = url.match(/\/([^\/?#]+\.pdf)(?:[?#]|$)/i);
                res.filename = m ? decodeURIComponent(m[1]) : "document.pdf";
                return res;
              }

              const elems = Array.from(document.querySelectorAll("embed, object, iframe"));
              for (const el of elems) {
                const src = el.getAttribute("src") || el.getAttribute("data") || el.src || el.data || null;
                const type = (el.type || "").toLowerCase();

                if (type.includes("pdf") || (src && /\.pdf(\?|#|$)/i.test(src))) {
                  res.found = true;
                  res.detectionType = src?.startsWith("blob:") ? "blob"
                                      : src?.startsWith("data:") ? "data"
                                      : "embedded_pdf";
                  res.src = src || null;
                  if (src) {
                    const m = src.match(/\/([^\/?#]+\.pdf)(?:[?#]|$)/i);
                    res.filename = m ? decodeURIComponent(m[1]) : "document.pdf";
                  }
                  return res;
                }

                if (src && src.startsWith("data:") && src.indexOf("application/pdf") !== -1) {
                  res.found = true;
                  res.detectionType = "data";
                  res.src = src;
                  res.filename = "document.pdf";
                  return res;
                }

                if (src && src.startsWith("blob:")) {
                  res.found = true;
                  res.detectionType = "blob";
                  res.src = src;
                  res.filename = "document.pdf";
                  return res;
                }
              }

              if (document.contentType && /pdf/i.test(document.contentType)) {
                res.found = true;
                res.detectionType = "document_contentType";
                res.src = url;
                res.filename = "document.pdf";
                return res;
              }

              res.message = "no_pdf_detected";
              return res;
            } catch (err) {
              return { found: false, error: String(err) };
            }
          }
        });

        let detection = { found: false, message: "no_result_from_frames" };
        for (const frameRes of results) {
          if (frameRes && frameRes.result && frameRes.result.found) {
            detection = frameRes.result;
            break;
          }
        }

        sendResponse(detection);
      } catch (err) {
        sendResponse({ found: false, error: String(err) });
      }
    })();

    return true;
  }

  // ----------------------------
  // STEP 2: FETCH (direct_url only for now)
  // ----------------------------
  if (message.action === "FETCH_PDF_BYTES") {
    (async () => {
      try {
        const { src, detectionType, filename } = message.info || {};

        if (!src) {
          sendResponse({ ok: false, error: "no_src_provided" });
          return;
        }

        if (detectionType !== "direct_url") {
          sendResponse({ ok: false, error: "unsupported_detectionType_for_now" });
          return;
        }

        const response = await fetch(src);
        const arrayBuffer = await response.arrayBuffer();
        const base64Data = arrayBufferToBase64(arrayBuffer);

        cachedPdf = {
          base64: base64Data,
          sizeBytes: arrayBuffer.byteLength,
          filename: filename || src.split("/").pop() || "document.pdf"
        };

        sendResponse({
          ok: true,
          ...cachedPdf
        });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
    })();

    return true;
  }

  // ----------------------------
  // STEP 3: PROVIDE CACHED PDF FOR EMAIL
  // ----------------------------
  if (message.action === "GET_CACHED_PDF") {
    if (cachedPdf) {
      sendResponse({ ok: true, ...cachedPdf });
    } else {
      sendResponse({ ok: false, error: "no_cached_pdf" });
    }
    return true;
  }
});

// Helper
function arrayBufferToBase64(buffer) {
  let binary = "";
  let bytes = new Uint8Array(buffer);
  let len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
