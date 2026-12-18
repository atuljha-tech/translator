document.getElementById('grantBtn').addEventListener('click', async () => {
  const statusEl = document.getElementById('status');
  statusEl.className = 'status';
  statusEl.textContent = 'Requesting microphone access…';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    await chrome.storage.local.set({ micPermissionGranted: true });
    statusEl.textContent =
      'Microphone granted! You can close this tab and click Start Translating in the popup.';
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent =
      'Permission denied: ' + (err instanceof Error ? err.message : 'Unknown error');
  }
});
