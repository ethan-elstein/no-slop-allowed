import assert from "node:assert/strict";
import { test } from "node:test";
import { imageSize } from "./util.js";

test("imageSize reads PNG, GIF, WebP and JPEG headers", () => {
  const png = Buffer.alloc(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png.writeUInt32BE(450, 16);
  png.writeUInt32BE(221, 20);
  assert.deepEqual(imageSize(png), { width: 450, height: 221 });

  const gif = Buffer.alloc(13);
  gif.write("GIF89a", 0, "ascii");
  gif.writeUInt16LE(640, 6);
  gif.writeUInt16LE(360, 8);
  assert.deepEqual(imageSize(gif), { width: 640, height: 360 });

  const webp = Buffer.alloc(30);
  webp.write("RIFF", 0, "ascii");
  webp.write("WEBPVP8X", 8, "ascii");
  webp.writeUIntLE(1023, 24, 3);
  webp.writeUIntLE(1279, 27, 3);
  assert.deepEqual(imageSize(webp), { width: 1024, height: 1280 });

  // SOI, an APP0 segment, then SOF0 with height 850 / width 1540
  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x52, 0x06, 0x04, 0x03, 0x01, 0x22, 0x00,
  ]);
  assert.deepEqual(imageSize(jpeg), { width: 1540, height: 850 });

  assert.equal(imageSize(Buffer.from("not an image at all")), null);
});
