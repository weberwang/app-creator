/** 限制单张图像的像素数，避免解码时意外耗尽内存。 */
export const DEFAULT_MAX_PIXELS = 16_000_000;

/** 限制单个输入文件大小，避免读取文件时占用过多内存。 */
export const MAX_INPUT_BYTES = 128 * 1024 * 1024;
