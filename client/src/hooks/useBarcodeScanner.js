import { useEffect, useRef } from 'react';

/**
 * Universal Hardware Barcode Scanner (HID Keyboard Emulation) Hook
 *
 * Hardware barcode scanner keyboard listener:
 * "Web data-entry screens broadly must capture hardware barcode scanners without manual focus shifts."
 *
 * Physical USB/Bluetooth 1D & 2D barcode scanners emulate an HID keyboard that streams
 * ASCII keystrokes with ultra-low latency (< 50ms per key) terminated by an 'Enter' key.
 *
 * @param {Function} onScan Callback invoked with the scanned string: (barcode) => void
 * @param {Object} [options]
 * @param {number} [options.maxIntervalMs=60] Maximum milliseconds between characters to qualify as hardware scan
 * @param {number} [options.minBarcodeLength=3] Minimum characters for a valid barcode
 * @param {boolean} [options.enabled=true] Enable or disable the global listener
 */
export function useBarcodeScanner(onScan, options = {}) {
  const {
    maxIntervalMs = 60,
    minBarcodeLength = 3,
    enabled = true,
  } = options;

  const bufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const onScanRef = useRef(onScan);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(e) {
      // Ignore functional and modifier keys
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const now = Date.now();
      const delta = now - lastKeyTimeRef.current;
      lastKeyTimeRef.current = now;

      if (e.key === 'Enter') {
        const barcode = bufferRef.current.trim();
        bufferRef.current = '';

        if (barcode.length >= minBarcodeLength) {
          // If the event target is a text input, prevent form submission if it's a scanner burst
          if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) {
            // Check if input value ends with the scanned barcode
            e.preventDefault();
          }
          if (onScanRef.current) {
            onScanRef.current(barcode);
          }
        }
        return;
      }

      // If typed too slowly, reset the hardware buffer (it's human typing)
      if (delta > maxIntervalMs) {
        bufferRef.current = '';
      }

      // Capture single printable characters
      if (e.key.length === 1) {
        bufferRef.current += e.key;
      }
    }

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [enabled, maxIntervalMs, minBarcodeLength]);
}

export default useBarcodeScanner;
