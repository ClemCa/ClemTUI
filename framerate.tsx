import { CreateSignal, CreateTUI } from "./index";

const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";
const noise = CreateSignal("");
const shades = ".,:;-+*=%#@";
let pixels = Buffer.alloc(0);
let pending = false;
let start = performance.now();
let frames = 0;
let fps = "--";

function nextFrame() {
    pending = false;
    const width = process.stdout.columns || 80;
    const height = process.stdout.rows || 24;
    const size = (width + 1) * height - 1;
    if (pixels.length !== size) pixels = Buffer.alloc(size);
    let i = 0;
    for (let y = 0; y < height; y++) {
        if (y) pixels[i++] = 10;
        for (let x = 0; x < width; x++) {
            pixels[i++] = shades.charCodeAt(Math.floor(Math.random() * shades.length));
        }
    }
    noise.value = pixels.toString("ascii");
}

function Framerate() {
    const now = performance.now();
    if (now - start >= 500) {
        fps = (frames * 1000 / (now - start)).toFixed(1);
        frames = 0;
        start = now;
    }
    frames++;

    // Only a rendered frame requests a successor, so stopping ends the loop.
    if (interactive && !pending) {
        pending = true;
        setImmediate(() => {
            if (process.stdout.writableNeedDrain) process.stdout.once("drain", nextFrame);
            else nextFrame();
        });
    }

    return <>
        <screen><text>{noise}</text></screen>
        <screen z={1}>
            <absolute height={1}><text>[ {fps} FPS ]</text></absolute>
        </screen>
    </>;
}

nextFrame();
CreateTUI(Framerate, {}).run();
