declare module "jpeg-js" {
  export function decode(
    jpegData: Uint8Array | Buffer,
    options?: {
      useTArray?: boolean;
      formatAsRGBA?: boolean;
      maxMemoryUsageInMB?: number;
    },
  ): {
    width: number;
    height: number;
    data: Uint8Array;
  };
}
