import { CreateSignal, CreateTUI, type Signal } from "./index";
import type { JSX } from "./jsx-runtime";

const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";
const flat = process.argv.includes("--flat");
const frame = CreateSignal(0);
const fps = CreateSignal("--");
const shades = ".,:;-+*=%#@";
let pixels = Buffer.alloc(0);
let pending = false;
let start = performance.now();
let frames = 0;

function noise(width: number, height: number) {
    const size = (width + 1) * height - 1;
    if (pixels.length !== size) pixels = Buffer.alloc(size);
    let i = 0;
    for (let y = 0; y < height; y++) {
        if (y) pixels[i++] = 10;
        for (let x = 0; x < width; x++) {
            pixels[i++] = shades.charCodeAt(Math.floor(Math.random() * shades.length));
        }
    }
    return pixels.toString("ascii");
}

type SplitProps = { text: Signal<string>; width: number; height: number; across: boolean };

// Each mounted split owns a derivation. Its tuple fields are themselves
// signals, so passing a half to a child doesn't subscribe the component.
function Split({ text, width, height, across }: SplitProps): JSX.Element {
    if (width === 1 && height === 1) return <text>{text}</text>;
    if (height === 1 || (across && width > 1)) {
        const left = Math.floor(width / 2);
        const halves = text.derived(value => {
            const rows = value.split("\n");
            return [
                rows.map(row => row.slice(0, left)).join("\n"),
                rows.map(row => row.slice(left)).join("\n"),
            ] as const;
        });
        return <horizontal>
            <Split text={halves[0]} width={left} height={height} across={false} />
            <Split text={halves[1]} width={width - left} height={height} across={false} />
        </horizontal>;
    }
    const top = Math.floor(height / 2);
    const newline = top * (width + 1) - 1;
    const halves = text.derived(value => [value.slice(0, newline), value.slice(newline + 1)] as const);
    return <vertical>
        <Split text={halves[0]} width={width} height={top} across />
        <Split text={halves[1]} width={width} height={height - top} across />
    </vertical>;
}

function nextFrame() {
    pending = false;
    const now = performance.now();
    if (now - start >= 500) {
        fps.value = (frames * 1000 / (now - start)).toFixed(1);
        frames = 0;
        start = now;
    }
    frame.value++;
}

// A mounted text binding requests the next frame, so stopping ends the loop.
function clock() {
    frame.value;
    frames++;
    if (interactive && !pending) {
        pending = true;
        setImmediate(() => {
            if (process.stdout.writableNeedDrain) process.stdout.once("drain", nextFrame);
            else nextFrame();
        });
    }
    return "";
}

function Framerate() {
    const width = process.stdout.columns || 80, height = process.stdout.rows || 24;
    const text = frame.derived(() => noise(width, height));
    return <>
        <screen>{flat ? <text>{text}</text> : <Split text={text} width={width} height={height} across />}</screen>
        <screen z={1}>
            <absolute height={1}><text>{clock}[ {fps} FPS ]</text></absolute>
        </screen>
    </>;
}

CreateTUI(Framerate, {}).run();
