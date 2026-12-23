import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';

@Component({
  selector: 'app-root',
  imports: [],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements AfterViewInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  readonly allowedFormats = ['QRCode', 'Code128'] as const;
  readonly scannedResults = signal<string[]>([]);
  readonly availableDevices = signal<MediaDeviceInfo[]>([]);
  readonly selectedDeviceId = signal('');
  readonly errorMessage = signal('');
  readonly hasDevices = computed(() => this.availableDevices().length > 0);

  private stream: MediaStream | undefined;
  private animationFrame = 0;
  private isDecoding = false;

  readonly readerOptions: ReaderOptions = {
    formats: [...this.allowedFormats],
    tryHarder: true,
    maxNumberOfSymbols: 1,
  };

  constructor() {
    this.destroyRef.onDestroy(() => this.stopScanner());
  }

  ngAfterViewInit(): void {
    void this.findAndStartCamera();
  }

  ngOnDestroy(): void {
    this.stopScanner();
  }

  async findAndStartCamera(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.errorMessage.set('Camera access is not supported by this browser.');
      return;
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      this.availableDevices.set(cameras);
      this.errorMessage.set('');

      const preferredCamera = cameras.find((camera) => camera.label && !camera.label.includes('front'));
      await this.startCamera(preferredCamera?.deviceId ?? cameras[0]?.deviceId);
    } catch (error) {
      this.onError(error);
    }
  }

  async onDeviceSelectChange(event: Event): Promise<void> {
    const target = event.target as HTMLSelectElement;
    await this.startCamera(target.value);
  }

  private async startCamera(deviceId?: string): Promise<void> {
    this.stopStream();

    const video = this.video()?.nativeElement;
    if (!video) {
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 3840 }, height: { ideal: 2160 }, facingMode: 'environment' }
          : { width: { ideal: 3840 }, height: { ideal: 2160 }, facingMode: 'environment' },
        audio: false,
      });

      video.srcObject = this.stream;
      await video.play();
      this.selectedDeviceId.set(deviceId ?? this.stream.getVideoTracks()[0]?.getSettings().deviceId ?? '');
      this.errorMessage.set('');
      this.scanFrame();
    } catch (error) {
      this.onError(error);
    }
  }

  private async scanFrame(): Promise<void> {
    const video = this.video()?.nativeElement;
    const canvas = this.canvas()?.nativeElement;

    if (!video || !canvas || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      if (this.stream) {
        this.animationFrame = requestAnimationFrame(() => void this.scanFrame());
      }
      return;
    }

    if (!this.isDecoding) {
      this.isDecoding = true;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });

      if (context) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);

        try {
          const results = await readBarcodes(imageData, this.readerOptions);
          const result = results.find((item) => item.isValid);
          if (result?.text) {
            this.scannedResults.update((current) =>
              current.includes(result.text) ? current : [result.text, ...current].slice(0, 20),
            );
          }
        } catch (error) {
          this.onError(error);
        }
      }

      this.isDecoding = false;
    }

    if (this.stream) {
      this.animationFrame = requestAnimationFrame(() => void this.scanFrame());
    }
  }

  private stopScanner(): void {
    cancelAnimationFrame(this.animationFrame);
    this.stopStream();
  }

  private stopStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    cancelAnimationFrame(this.animationFrame);
  }

  private onError(error: unknown): void {
    const message = error instanceof Error ? error.message : 'Barcode scanning error.';
    this.errorMessage.set(message);
    console.error('Barcode scanning error:', error);
  }
}
