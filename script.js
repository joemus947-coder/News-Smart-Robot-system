
// ==========================================
// NEXUS ROBOTICS - MAIN JAVASCRIPT
// ESP32 + L298N + ESP32-CAM + DFPLAYER MINI
// ==========================================

const $ = (id) => document.getElementById(id);

const state = {
  socket: null,
  connected: false,
  cameraConnected: false,
  audioEnabled: false,
  isPlaying: false,
  currentTrack: 1,
  volume: 20,
  speed: 50,
  joystickX: 0,
  joystickY: 0,
  joystickActive: false,
  emergencyStopped: false
};

let toastTimer;
let movementTimer;

// ------------------------------------------
// NOTIFICATION
// ------------------------------------------

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2600);
}

// ------------------------------------------
// PAGE NAVIGATION
// ------------------------------------------

const pageNames = {
  dashboard: "Dashboard",
  controller: "Robot Controller",
  camera: "Camera Monitoring",
  settings: "Settings"
};

function openPage(page) {
  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle("active", section.id === page);
  });

  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === page);
  });

  $("pageTitle").textContent = pageNames[page] || "Dashboard";
  $("sidebar").classList.remove("open");

  if (page === "camera" && state.cameraConnected) {
    refreshCamera();
  }
}

document.querySelectorAll(".nav-link").forEach(button => {
  button.addEventListener("click", () => {
    openPage(button.dataset.page);
  });
});

document.querySelectorAll("[data-goto]").forEach(button => {
  button.addEventListener("click", () => {
    openPage(button.dataset.goto);
  });
});

$("menuBtn").addEventListener("click", () => {
  $("sidebar").classList.toggle("open");
});

// ------------------------------------------
// ESP32 WEBSOCKET CONNECTION
// ------------------------------------------

function getWebSocketURL() {
  return $("wsUrl").value.trim();
}

function connectESP32() {
  const url = getWebSocketURL();

  if (!url) {
    showToast("Please enter the ESP32 WebSocket URL.");
    return;
  }

  if (state.socket) {
    state.socket.onopen = null;
    state.socket.onclose = null;
    state.socket.onerror = null;
    state.socket.onmessage = null;

    try {
      state.socket.close();
    } catch (error) {}
  }

  updateConnectionUI(false, "Connecting...");

  try {
    const socket = new WebSocket(url);
    state.socket = socket;

    socket.onopen = () => {
      if (state.socket !== socket) return;

      state.connected = true;
      updateConnectionUI(true, "Connected");
      showToast("ESP32 connected successfully.");

      sendCommand({
        type: "status"
      });
    };

    socket.onmessage = (event) => {
      if (state.socket !== socket) return;

      try {
        const data = JSON.parse(event.data);
        handleESP32Data(data);
      } catch (error) {
        console.log("ESP32 message:", event.data);
      }
    };

    socket.onerror = () => {
      if (state.socket !== socket) return;
      updateConnectionUI(false, "Connection error");
    };

    socket.onclose = () => {
      if (state.socket !== socket) return;

      state.connected = false;
      updateConnectionUI(false, "Disconnected");
      stopMovement(false);
    };

  } catch (error) {
    updateConnectionUI(false, "Connection failed");
    showToast("Unable to connect. Check the WebSocket URL.");
  }
}

function updateConnectionUI(connected, message) {
  state.connected = connected;

  $("sideConnection").textContent = message;
  $("dashboardConnection").textContent =
    connected ? "Online" : "Offline";

  $("connectionStatus").innerHTML = `
    <span class="connection-dot ${connected ? "online" : ""}"></span>
    ${message}
  `;

  $("sideDot").classList.toggle("online", connected);

  if (!connected) {
    $("sideDot").classList.remove("online");
  }
}

function sendCommand(data) {
  if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
    return false;
  }

  state.socket.send(JSON.stringify(data));
  return true;
}

function handleESP32Data(data) {
  // Optional status information sent by ESP32
  if (data.status) {
    console.log("Robot status:", data.status);
  }

  if (typeof data.speed === "number") {
    $("dashboardSpeed").textContent = `${data.speed}%`;
  }

  if (typeof data.audio === "boolean") {
    setAudioUI(data.audio);
  }
}

// ------------------------------------------
// MOVEMENT CONTROLLER - VIRTUAL JOYSTICK
// ------------------------------------------

const joystick = $("joystick");
const joystickKnob = $("joystickKnob");

const joystickLimit = 72;

function updateJoystickPosition(event) {
  const rect = joystick.getBoundingClientRect();

  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;

  let x = event.clientX - centerX;
  let y = event.clientY - centerY;

  const distance = Math.sqrt(x * x + y * y);

  if (distance > joystickLimit) {
    const ratio = joystickLimit / distance;
    x *= ratio;
    y *= ratio;
  }

  joystickKnob.style.left = `calc(50% + ${x}px)`;
  joystickKnob.style.top = `calc(50% + ${y}px)`;

  // Normalize values between -1 and 1.
  // Positive Y means forward.
  state.joystickX = Number((x / joystickLimit).toFixed(2));
  state.joystickY = Number((-y / joystickLimit).toFixed(2));

  updateMovementStatus();
  transmitMovement();
}

function updateMovementStatus() {
  const x = state.joystickX;
  const y = state.joystickY;

  let direction = "STOPPED";

  if (Math.abs(x) < 0.15 && Math.abs(y) < 0.15) {
    direction = "STOPPED";
  } else if (Math.abs(y) > Math.abs(x)) {
    direction = y > 0 ? "FORWARD" : "BACKWARD";
  } else {
    direction = x > 0 ? "RIGHT" : "LEFT";
  }

  $("movementStatus").textContent = direction;
}

function transmitMovement() {
  if (!state.connected || state.emergencyStopped) return;

  sendCommand({
    type: "movement",
    x: state.joystickX,
    y: state.joystickY,
    speed: state.speed
  });
}

function startMovement(event) {
  if (!state.connected) {
    showToast("Connect the ESP32 before controlling the robot.");
    return;
  }

  if (state.emergencyStopped) {
    showToast("Release Emergency Stop before moving.");
    return;
  }

  event.preventDefault();

  state.joystickActive = true;

  try {
    joystick.setPointerCapture(event.pointerId);
  } catch (error) {}

  updateJoystickPosition(event);

  clearInterval(movementTimer);

  movementTimer = setInterval(() => {
    if (state.joystickActive) {
      transmitMovement();
    }
  }, 100);
}

function moveJoystick(event) {
  if (!state.joystickActive) return;
  event.preventDefault();
  updateJoystickPosition(event);
}

function stopMovement(sendStop = true) {
  state.joystickActive = false;
  state.joystickX = 0;
  state.joystickY = 0;

  clearInterval(movementTimer);

  joystickKnob.style.left = "50%";
  joystickKnob.style.top = "50%";

  updateMovementStatus();

  if (sendStop && state.connected) {
    sendCommand({
      type: "movement",
      x: 0,
      y: 0,
      speed: 0,
      command: "stop"
    });
  }
}

joystick.addEventListener("pointerdown", startMovement);
joystick.addEventListener("pointermove", moveJoystick);

joystick.addEventListener("pointerup", () => {
  stopMovement(true);
});

joystick.addEventListener("pointercancel", () => {
  stopMovement(true);
});

joystick.addEventListener("lostpointercapture", () => {
  if (state.joystickActive) stopMovement(true);
});

// ------------------------------------------
// MOTOR SPEED
// ------------------------------------------

$("speedSlider").addEventListener("input", (event) => {
  state.speed = Number(event.target.value);

  $("speedValue").textContent = `${state.speed}%`;
  $("dashboardSpeed").textContent = `${state.speed}%`;

  if (state.joystickActive) {
    transmitMovement();
  }
});

// ------------------------------------------
// EMERGENCY STOP
// ------------------------------------------

$("emergencyBtn").addEventListener("click", () => {
  state.emergencyStopped = true;

  stopMovement(true);

  sendCommand({
    type: "emergency_stop",
    command: "stop"
  });

  $("movementStatus").textContent = "EMERGENCY STOP";
  showToast("Emergency stop command sent.");
});

// Re-enable movement after the emergency stop.
$("movementStatus").addEventListener("click", () => {
  if (!state.emergencyStopped) return;

  state.emergencyStopped = false;
  $("movementStatus").textContent = "STOPPED";
  showToast("Movement control is ready.");
});

// ------------------------------------------
// AUDIO CONTROLLER - DFPLAYER MINI
// ------------------------------------------

function setAudioUI(enabled) {
  state.audioEnabled = enabled;

  $("audioToggle").classList.toggle("on", enabled);
  $("audioStatus").textContent = enabled ? "ON" : "OFF";
  $("dashboardAudio").textContent = enabled ? "ON" : "OFF";

  $("audioToggle").setAttribute("aria-pressed", String(enabled));

  document.querySelectorAll(".audio-control-btn, .track-item")
    .forEach(button => {
      button.disabled = !enabled;
    });
}

function audioCommand(action, extra = {}) {
  if (!state.connected) {
    showToast("Connect ESP32 before using audio controls.");
    return false;
  }

  return sendCommand({
    type: "audio",
    action,
    ...extra
  });
}

// Audio ON/OFF.
// This is a software audio control, not a physical power switch.
$("audioToggle").addEventListener("click", () => {
  const nextState = !state.audioEnabled;

  if (audioCommand(nextState ? "enable" : "disable")) {
    setAudioUI(nextState);
    showToast(nextState ? "Audio system enabled." : "Audio system disabled.");
  }
});

function playTrack(trackNumber) {
  if (!state.audioEnabled) {
    showToast("Turn on the audio system first.");
    return;
  }

  const success = audioCommand("play", {
    track: trackNumber
  });

  if (!success) return;

  state.currentTrack = trackNumber;
  state.isPlaying = true;

  $("trackName").textContent = getTrackName(trackNumber);
  $("trackNumber").textContent = `Track ${String(trackNumber).padStart(2, "0")}`;

  updatePlayButton();

  document.querySelectorAll(".track-item").forEach(item => {
    item.classList.toggle(
      "selected",
      Number(item.dataset.track) === trackNumber
    );
  });
}

function getTrackName(number) {
  const names = {
    1: "Welcome",
    2: "Robot Starting",
    3: "Warning",
    4: "Moving Forward",
    5: "Shutdown"
  };

  return names[number] || `Track ${number}`;
}

function updatePlayButton() {
  $("playPause").innerHTML = state.isPlaying
    ? '<i class="fa-solid fa-pause"></i>'
    : '<i class="fa-solid fa-play"></i>';

  $("playPause").setAttribute(
    "aria-label",
    state.isPlaying ? "Pause" : "Play"
  );
}

$("playPause").addEventListener("click", () => {
  if (!state.audioEnabled) {
    showToast("Turn on the audio system first.");
    return;
  }

  const action = state.isPlaying ? "pause" : "resume";

  if (audioCommand(action)) {
    state.isPlaying = !state.isPlaying;
    updatePlayButton();
  }
});

$("previousTrack").addEventListener("click", () => {
  if (!state.audioEnabled) return;

  const previous = state.currentTrack <= 1
    ? 5
    : state.currentTrack - 1;

  playTrack(previous);
});

$("nextTrack").addEventListener("click", () => {
  if (!state.audioEnabled) return;

  const next = state.currentTrack >= 5
    ? 1
    : state.currentTrack + 1;

  playTrack(next);
});

document.querySelectorAll(".track-item").forEach(button => {
  button.addEventListener("click", () => {
    playTrack(Number(button.dataset.track));
  });
});

// Volume: DFPlayer Mini normally uses values from 0 to 30.
$("volumeSlider").addEventListener("input", (event) => {
  state.volume = Number(event.target.value);
  $("volumeValue").textContent = state.volume;

  if (state.audioEnabled && state.connected) {
    sendCommand({
      type: "audio",
      action: "volume",
      volume: state.volume
    });
  }
});

// ------------------------------------------
// ESP32-CAM CAMERA
// ------------------------------------------

function getCameraURL() {
  return $("cameraUrl").value.trim();
}

function refreshCamera() {
  const url = getCameraURL();

  if (!url) {
    showToast("Enter the camera stream URL first.");
    return;
  }

  state.cameraConnected = false;

  $("cameraStatus").textContent = "CONNECTING";
  $("dashboardCamera").textContent = "Connecting";
  $("cameraPlaceholder").style.display = "flex";
  $("cameraStream").style.display = "none";

  // Cache-busting query for a fresh stream request.
  const separator = url.includes("?") ? "&" : "?";
  $("cameraStream").src = `${url}${separator}t=${Date.now()}`;
}

$("cameraStream").addEventListener("load", () => {
  state.cameraConnected = true;

  $("cameraStream").style.display = "block";
  $("cameraPlaceholder").style.display = "none";

  $("cameraStatus").textContent = "LIVE";
  $("dashboardCamera").textContent = "Connected";
});

$("cameraStream").addEventListener("error", () => {
  state.cameraConnected = false;

  $("cameraStream").style.display = "none";
  $("cameraPlaceholder").style.display = "flex";

  $("cameraStatus").textContent = "OFFLINE";
  $("dashboardCamera").textContent = "Not connected";
});

$("connectCamera").addEventListener("click", refreshCamera);

$("snapshotCamera").addEventListener("click", () => {
  const url = $("snapshotUrl").value.trim();

  if (!url) {
    showToast("Enter the snapshot URL first.");
    return;
  }

  window.open(url, "_blank", "noopener");
});

$("fullscreenCamera").addEventListener("click", async () => {
  const frame = $("cameraStream");

  if (!state.cameraConnected) {
    showToast("Connect the camera first.");
    return;
  }

  try {
    if (frame.requestFullscreen) {
      await frame.requestFullscreen();
    } else if (frame.webkitRequestFullscreen) {
      frame.webkitRequestFullscreen();
    }
  } catch (error) {
    showToast("Fullscreen is not available on this device.");
  }
});

// ------------------------------------------
// SETTINGS
// ------------------------------------------

function loadSettings() {
  const savedWS = localStorage.getItem("nexus_ws_url");
  const savedCamera = localStorage.getItem("nexus_camera_url");
  const savedSnapshot = localStorage.getItem("nexus_snapshot_url");

  if (savedWS) $("wsUrl").value = savedWS;
  if (savedCamera) $("cameraUrl").value = savedCamera;
  if (savedSnapshot) $("snapshotUrl").value = savedSnapshot;
}

$("saveConnection").addEventListener("click", () => {
  const url = getWebSocketURL();

  if (!url.startsWith("ws://") && !url.startsWith("wss://")) {
    showToast("Please enter a valid WebSocket URL.");
    return;
  }

  localStorage.setItem("nexus_ws_url", url);
  connectESP32();
});

$("saveCamera").addEventListener("click", () => {
  localStorage.setItem("nexus_camera_url", getCameraURL());
  localStorage.setItem(
    "nexus_snapshot_url",
    $("snapshotUrl").value.trim()
  );

  showToast("Camera settings saved.");
});

// ------------------------------------------
// INITIALIZATION
// ------------------------------------------

function initialize() {
  loadSettings();

  setAudioUI(false);
  updatePlayButton();

  $("dashboardSpeed").textContent = `${state.speed}%`;
  $("speedValue").textContent = `${state.speed}%`;

  updateConnectionUI(false, "Disconnected");

  // No automatic hardware connection.
  // Use Settings > Save & Connect to connect.
}

initialize();

// Stop motors if the browser page is being hidden or closed.
window.addEventListener("pagehide", () => {
  stopMovement(true);
});
