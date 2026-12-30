import { ASCII, CreateSignal, CreateTUI, Image, Tabs, Terminal, type ImageFit, type RGBAImage } from "clemtui";

// A local test image, so the demo also works offline with no files on hand.
function sunset(): RGBAImage {
    const scale = 6, width = 160 * scale, height = 90 * scale;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let row = 0; row < height; row++) {
        const y = row / scale;
        const sky = [89 + y * 4, 55 + y * 1.8, 152 - y, 255];
        for (let col = 0; col < width; col++) {
            const x = col / scale;
            const ridge = 52 + 6 * Math.sin(x / 8) - 13 * Math.cos(x / 23);
            const wave = x - 90 + 5 * Math.sin(y * 4);
            const sun = Math.hypot(x - 90, y - 37) < 18;
            const rgba = y >= 64 ? Math.abs(wave) < 14 ? [255, 164, 83, 255] : [24, 57, 98, 255]
                : y > ridge ? [27, 24, 59, 255]
                : sun ? [255, 247, 185, 255] : sky;
            data.set(rgba, (row * width + col) * 4);
        }
    }
    return { width, height, data };
}

const args = process.argv.slice(2);
const src = args.find(arg => arg !== "--high-res") ?? sunset();
const interactive = process.stdout.isTTY && process.env.TERM !== "dumb";

function Media() {
    const fit = CreateSignal<ImageFit>("fill");
    const highRes = CreateSignal(args.includes("--high-res"));
    const inside = CreateSignal(false);
    const border = inside.derived(active => active ? "cyan" : "white");
    return () => <vertical>
        <horizontal gap={2}>
            <Tabs options={["fill", "cover", "stretch"]} value={fit} onChange={v => { fit.value = v as ImageFit; }}
                onKey={({ key, ctrl, alt, held }) => {
                    if (key !== "h" || ctrl || alt || held) return false;
                    highRes.value = !highRes.value;
                    return true;
                }} />
            <text bold>{() => highRes.value ? "High-res / ASCII" : "Image / ASCII"}</text>
        </horizontal>
        <horizontal flexHeight={interactive ? 40 : 50} gap={1}>
            <Image src={src} highRes={highRes} fit={fit} flexWidth={50} flexHeight={100} />
            <ASCII src={src} fit={fit} width={0} expand={{ width: true, height: true }} color="yellow" />
        </horizontal>
        {interactive && <box height={0} expand={{ width: true, height: true }} border={{ type: "round", color: border }}>
            <Terminal command={[process.execPath, `${import.meta.dir}/gallery.tsx`]}
                onFocus={() => { inside.value = true; }} onBlur={() => { inside.value = false; }} />
        </box>}
        {interactive && <text>{() => inside.value ? "Shift+Tab: leave gallery" : "←/→: fit · h: high-res · Tab: gallery"} · Ctrl+C</text>}
    </vertical>;
}

CreateTUI(Media, {}).run();
