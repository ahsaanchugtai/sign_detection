const API_URL = "https://gamma-matching-squishy.ngrok-free.dev/predict";
const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const predictionDiv = document.getElementById("prediction");
const confidenceDiv = document.getElementById("confidence");
const statusDiv = document.getElementById("status");
const suggestionsList = document.getElementById("suggestions");
const sentenceBox = document.getElementById("sentence");

let sentence = "";
let predicting = false;
let predictionHistory = [];
const HISTORY_SIZE = 5;
const CONFIDENCE_THRESHOLD = 75;
let lastSent = 0;

const dictionary = [
  "HELLO",
  "HELP",
  "HOW",
  "HOUSE",
  "THANK",
  "THANKYOU",
  "YES",
  "NO",
  "WELCOME",
  "GOOD",
];

function getSuggestions(text) {
  return dictionary.filter((word) =>
    word.startsWith(text.toUpperCase())
  );
}

function getCanvasBlob() {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg");
  });
}

function getStablePrediction() {
  const counts = {};
  predictionHistory.forEach((p) => {
    counts[p] = (counts[p] || 0) + 1;
  });
  let best = null;
  let bestCount = 0;
  for (const p in counts) {
    if (counts[p] > bestCount) {
      best = p;
      bestCount = counts[p];
    }
  }
  return best;
}

function updateSuggestions(prefix) {
  suggestionsList.innerHTML = "";
  if (!prefix) return;
  const suggs = getSuggestions(prefix).slice(0, 3);
  suggs.forEach((s) => {
    const li = document.createElement("li");
    li.innerText = s;
    suggestionsList.appendChild(li);
  });
}

async function sendPredictionFromCanvas() {
  if (predicting) return;
  // throttle to ~1.5s
  if (Date.now() - lastSent < 1500) return;
  lastSent = Date.now();

  predicting = true;
  canvas.width = 224;
  canvas.height = 224;

  const blob = await getCanvasBlob();
  if (!blob) {
    console.error("Failed to create image blob");
    predicting = false;
    return;
  }

  async function sendBlobToAPI(inputBlob) {
    const formData = new FormData();
    formData.append("image", inputBlob, "frame.jpg");
    const res = await fetch(API_URL, { method: "POST", body: formData });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`API error ${res.status}: ${body}`);
    }
    return res.json();
  }

  try {
    statusDiv.innerText = "Sending (crop)";
    let data = await sendBlobToAPI(blob);
    let prediction = data.prediction || "Nothing";
    let confidence = Number(data.confidence) || 0;

    // If cropped image gives no useful class, try full-frame as a fallback once
    if ((prediction === "Nothing" || confidence < CONFIDENCE_THRESHOLD) && video.videoWidth && video.videoHeight) {
      try {
        statusDiv.innerText = "Sending (full frame fallback)";
        const fullCanvas = document.createElement("canvas");
        fullCanvas.width = 224;
        fullCanvas.height = 224;
        const fctx = fullCanvas.getContext("2d");
        fctx.drawImage(video, 0, 0, 224, 224);
        const fullBlob = await new Promise((resolve) => fullCanvas.toBlob(resolve, "image/jpeg"));
        if (fullBlob) {
          const fullData = await sendBlobToAPI(fullBlob);
          const fullPred = fullData.prediction || "Nothing";
          const fullConf = Number(fullData.confidence) || 0;
          // prefer full-frame result if it's a real class or higher confidence
          if (fullPred !== "Nothing" && fullConf >= confidence) {
            data = fullData;
            prediction = fullPred;
            confidence = fullConf;
          }
        }
      } catch (e) {
        console.warn("Full-frame fallback failed:", e);
      }
    }

    // Final checks
    if (Number(data.confidence) < CONFIDENCE_THRESHOLD) {
      predictionDiv.innerText = "Unknown";
      confidenceDiv.innerText = Number(data.confidence) + "%";
      statusDiv.innerText = "Low confidence";
      predicting = false;
      return;
    }

    const finalPrediction = data.prediction || "Nothing";
    const finalConfidence = Number(data.confidence) || 0;

    predictionHistory.push(finalPrediction);
    if (predictionHistory.length > HISTORY_SIZE) predictionHistory.shift();

    confidenceDiv.innerText = `${finalConfidence}%`;

    if (finalPrediction !== "Nothing") {
      sentence += sentence ? ` ${finalPrediction}` : finalPrediction;
      sentenceBox.value = sentence;
    }

    const stablePrediction = getStablePrediction();
    predictionDiv.innerText = stablePrediction || finalPrediction || "Waiting...";
    statusDiv.innerText = "OK";

    const prefix = stablePrediction || finalPrediction || "";
    updateSuggestions(prefix);
  } catch (error) {
    console.error("Prediction error:", error);
    statusDiv.innerText = "Error";
  } finally {
    predicting = false;
  }
}

function onResults(results) {
  // draw only hand region to canvas (224x224)
  if (!video.videoWidth || !video.videoHeight) return;

  if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
    statusDiv.innerText = "No hand";
    return;
  }

  const landmarks = results.multiHandLandmarks[0];
  // compute bounding box in normalized coords
  let minX = 1,
    minY = 1,
    maxX = 0,
    maxY = 0;
  landmarks.forEach((lm) => {
    if (lm.x < minX) minX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y > maxY) maxY = lm.y;
  });

  // add padding
  const pad = 0.15;
  minX = Math.max(0, minX - pad);
  minY = Math.max(0, minY - pad);
  maxX = Math.min(1, maxX + pad);
  maxY = Math.min(1, maxY + pad);

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const sx = Math.floor(minX * vw);
  const sy = Math.floor(minY * vh);
  const sw = Math.max(10, Math.floor((maxX - minX) * vw));
  const sh = Math.max(10, Math.floor((maxY - minY) * vh));

  const ctx = canvas.getContext("2d");
  // draw cropped hand region scaled to 224x224
  canvas.width = 224;
  canvas.height = 224;
  try {
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 224, 224);
  } catch (e) {
    // fallback: draw full frame
    ctx.drawImage(video, 0, 0, 224, 224);
  }

  // send cropped image to API (throttled)
  sendPredictionFromCanvas();
}

async function startCamera() {
  // init MediaPipe Hands
  const hands = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  hands.setOptions({
    maxNumHands: 1,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
  hands.onResults(onResults);

  const camera = new Camera(video, {
    onFrame: async () => {
      await hands.send({ image: video });
    },
    width: 640,
    height: 480,
  });
  camera.start();
}

document.getElementById("speakBtn").onclick = () => {
  if (!sentence) return;
  speechSynthesis.speak(new SpeechSynthesisUtterance(sentence));
};

document.getElementById("clearBtn").onclick = () => {
  sentence = "";
  sentenceBox.value = "";
  suggestionsList.innerHTML = "";
};

document.getElementById("downloadBtn").onclick = () => {
  const blob = new Blob([sentence], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "sentence.txt";
  a.click();
};

startCamera();