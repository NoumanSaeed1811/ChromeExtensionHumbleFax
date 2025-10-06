const mainPage = document.getElementById("mainPage");
const settingsPage = document.getElementById("settingsPage");
const openSettingsBtn = document.getElementById("openSettingsBtn");
const backToMainBtn = document.getElementById("backToMainBtn");

// ===== PAGE SWITCHING =====
if (openSettingsBtn) {
  openSettingsBtn.addEventListener("click", () => {
    mainPage.classList.add("hidden");
    settingsPage.classList.remove("hidden");
    loadSettings();
  });
}

if (backToMainBtn) {
  backToMainBtn.addEventListener("click", () => {
    settingsPage.classList.add("hidden");
    mainPage.classList.remove("hidden");
  });
}

// ===== FILE DETECTION =====
const filePreview = document.getElementById("filePreview");
const fileNameEl = document.getElementById("fileName");
const fileSizeEl = document.getElementById("fileSize");
const dropzone = document.getElementById("dropzone");
const formFields = document.getElementById("formFields");

document.addEventListener("DOMContentLoaded", () => {
  initDetection();
  initEmailSend();
  initSettingsSave();
});

// --------------------------
// DETECTION LOGIC
// --------------------------
async function initDetection() {
  const statusEl = document.getElementById("status");
  if (statusEl) statusEl.textContent = "Checking active tab for PDF...";

  chrome.runtime.sendMessage({ action: "DETECT_PDF_IN_TAB" }, (response) => {
    if (chrome.runtime.lastError) {
      console.error("Runtime error:", chrome.runtime.lastError);
      if (statusEl) statusEl.textContent = "Could not detect tab (runtime error).";
      return;
    }

    if (!response) {
      if (statusEl) statusEl.textContent = "No response from background.";
      return;
    }

    if (response.found) {
      if (dropzone) dropzone.classList.add("hidden");
      if (filePreview) filePreview.classList.remove("hidden");
      if (formFields) formFields.classList.remove("hidden");

      if (fileNameEl) fileNameEl.textContent = response.filename || "(PDF detected in tab)";
      if (fileSizeEl) fileSizeEl.textContent = "Unknown (fetching needed)";
      if (statusEl) statusEl.textContent = "PDF detected in active tab.";

      window.__detectedPdf = response;
      attachUseDetectedButton();
    } else {
      if (statusEl) statusEl.textContent = "No PDF detected in active tab.";
      if (dropzone) dropzone.classList.remove("hidden");
      if (formFields) formFields.classList.add("hidden");
    }
  });
}

// --------------------------
// PDF DOWNLOAD HELPER
// --------------------------
function downloadBase64Pdf(base64Data, filename = "document.pdf") {
  try {
    const byteCharacters = atob(base64Data);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();

    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);
  } catch (err) {
    console.error("❌ Error while downloading PDF:", err);
  }
}

// --------------------------
// USE DETECTED BUTTON
// --------------------------
function attachUseDetectedButton() {
  if (document.getElementById("useDetectedBtn")) return;
  const buttonsRow = document.querySelector(".buttons");
  if (!buttonsRow) return;

  const useBtn = document.createElement("button");
  useBtn.id = "useDetectedBtn";
  useBtn.textContent = "Use PDF";
  useBtn.style.background = "#4CAF50";
  useBtn.style.color = "#fff";

  useBtn.addEventListener("click", async () => {
    const info = window.__detectedPdf;
    if (!info) return alert("No detected PDF info available.");

    const statusEl = document.getElementById("status");
    if (statusEl) statusEl.textContent = "Fetching PDF from tab...";

    chrome.runtime.sendMessage({ action: "FETCH_PDF_BYTES", info }, (resp) => {
      if (chrome.runtime.lastError) {
        console.error("Runtime error during fetch:", chrome.runtime.lastError);
        statusEl.textContent = "Error fetching PDF.";
        return;
      }

      if (resp && resp.ok) {
        const { filename, sizeBytes, base64 } = resp;
        fileNameEl.textContent = filename || "(unnamed PDF)";
        fileSizeEl.textContent = FileUtils.formatBytes(sizeBytes);
        statusEl.textContent = "PDF fetched successfully!";
        window.__pdfBase64 = base64;
        window.__pdfFilename = filename;
      } else {
        statusEl.textContent = resp?.error ? "Error: " + resp.error : "Unknown fetch error.";
      }
    });
  });

  buttonsRow.appendChild(useBtn);
}

// --------------------------
// EMAIL SEND LOGIC
// --------------------------
async function initEmailSend() {
  const sendEmailBtn = document.getElementById("sendEmailBtn");
  if (!sendEmailBtn) return;

  sendEmailBtn.addEventListener("click", async () => {
    const statusEl = document.getElementById("status");
    statusEl.textContent = "Preparing email...";

    let pdfBase64 = window.__pdfBase64;
    let filename = window.__pdfFilename || "document.pdf";

    if (!pdfBase64) {
      const resp = await chrome.runtime.sendMessage({ action: "GET_CACHED_PDF" });
      if (resp && resp.ok) {
        pdfBase64 = resp.base64;
        filename = resp.filename || filename;
      } else {
        statusEl.textContent = "No PDF available to send.";
        return;
      }
    }

    //Load SendGrid API key + From Email from storage
    const { sendgridApiKey, sendgridFromEmail } = await chrome.storage.local.get(["sendgridApiKey", "sendgridFromEmail"]);
    if (!sendgridApiKey || !sendgridFromEmail) {
      statusEl.textContent = "⚠️ Please configure SendGrid settings first.";
      return;
    }

    const recipient = document.getElementById("emailInput").value.trim();
    const subject = document.getElementById("subjectInput").value.trim() || "HumbleFax — Sent PDF";
    const body = document.getElementById("bodyInput").value.trim() || "Attached is the PDF document.";

    if (!recipient) {
      statusEl.textContent = "⚠️ Please enter recipient email.";
      return;
    }

    try {
      const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${sendgridApiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: recipient }], subject }],
          from: { email: sendgridFromEmail },
          content: [{ type: "text/plain", value: body }],
          attachments: [
            {
              content: pdfBase64,
              filename,
              type: "application/pdf",
              disposition: "attachment"
            }
          ]
        })
      });

      if (response.ok) {
        statusEl.textContent = "✅ Email sent successfully";
      } else {
        const errText = await response.text();
        statusEl.textContent = "❌ SendGrid error: " + errText;
      }
    } catch (err) {
      statusEl.textContent = "❌ Request failed: " + err.message;
    }
  });
}

// --------------------------
// SETTINGS SAVE & LOAD
// --------------------------
function initSettingsSave() {
  const saveSettingsBtn = document.getElementById("saveSettingsBtn");
  if (!saveSettingsBtn) return;

  saveSettingsBtn.addEventListener("click", async () => {
    const apiKey = document.getElementById("apiKeyInput").value.trim();
    const fromEmail = document.getElementById("fromEmailInput").value.trim();

    if (!apiKey || !fromEmail) {
      alert("Please enter both API key and verified sender email.");
      return;
    }

    await chrome.storage.local.set({
      sendgridApiKey: apiKey,
      sendgridFromEmail: fromEmail
    });

    alert("✅ Settings saved securely!");
    document.getElementById("apiKeyInput").value = "";
    document.getElementById("fromEmailInput").value = "";
  });
}

async function loadSettings() {
  const { sendgridApiKey, sendgridFromEmail } = await chrome.storage.local.get(["sendgridApiKey", "sendgridFromEmail"]);
  if (sendgridApiKey) document.getElementById("apiKeyInput").value = "************"; // hidden
  if (sendgridFromEmail) document.getElementById("fromEmailInput").value = sendgridFromEmail;
}
