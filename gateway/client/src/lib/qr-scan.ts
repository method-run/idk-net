// Chrome on Android reads QR codes natively. Safari on iPhone does not, so jsQR reads
// the camera frames there. jsQR loads only when a scan needs it.

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

export type FrameReader = (video: HTMLVideoElement) => Promise<string | null>;

/**
 * Make a function that reads one camera frame and returns the QR code's text, or null.
 * Uses the browser's own reader when it has one, and jsQR when it does not.
 * Used by the QR scanner on the road screen.
 *
 * @complexity O(w*h) per frame
 */
export async function createFrameReader(): Promise<FrameReader> {
  const Native = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

  if (Native) {
    const detector = new Native({ formats: ['qr_code'] });

    return async (video) => {
      const codes = await detector.detect(video);
      return codes[0]?.rawValue ?? null;
    };
  }

  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });

  return async (video) => {
    if (!context || video.videoWidth === 0) return null;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(image.data, image.width, image.height)?.data ?? null;
  };
}
