const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Preserve explicit line breaks. Split on word, with full row break */
export function WrapText(text: string, columns: number): string[] {
    const limit = Math.floor(columns);
    if (!(limit > 0)) return [];
    const lines: string[] = [];
    // Measure exactly what will be painted. Never pass terminal controls through.
    const printable = Bun.stripANSI(text).replace(/\t/g, "    ").replace(/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, "");
    for (const paragraph of printable.split(/\r\n?|\n/)) {
        let line = "";
        let width = 0;
        let spaces = "";
        const flush = () => {
            lines.push(line);
            line = "";
            width = 0;
        };
        for (const token of paragraph.match(/ +|[^ ]+/g) ?? []) {
            if (token.startsWith(" ") && line) {
                spaces = token;
                continue;
            }
            const cells = Bun.stringWidth(token);
            if (line && width + spaces.length + cells > limit) {
                flush();
                spaces = "";
            }
            line += spaces;
            width += spaces.length;
            spaces = "";
            if (cells <= limit) {
                line += token;
                width += cells;
                continue;
            }
            for (const { segment } of graphemes.segment(token)) {
                const size = Bun.stringWidth(segment);
                if (line && width + size > limit) flush();
                // A glyph wider than the region stays intact for the drawer to clip.
                line += segment;
                width += size;
            }
        }
        lines.push(line + spaces.slice(0, Math.max(0, limit - width)));
    }
    return lines;
}

export function LayoutText(text: string, columns: number) {
    const lines = WrapText(text, columns);
    const width = lines.reduce((max, line) => Math.max(max, Bun.stringWidth(line)), 0);
    return { width, height: lines.length, lines };
}
