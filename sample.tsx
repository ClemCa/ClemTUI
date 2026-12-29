import { CreateTUI, type Signal } from "./index"

// HOW WOULD I USE MY LIBRARY?

const TUI = CreateTUI(StarterPage, {
    "data": 125
});

function StarterPage({ data }: { data: Signal<number> }) {
    console.log(data + 10);
    return (
        <>
        <screen>
            <vertical>
                <text>Welcome to ClemTUI!</text>
                <text>Data: {data}</text>
            </vertical>
        </screen>
        <screen z={1} align={{ vertical: "middle", horizontal: "center" }}>
            <box width={20} height={10} border={{ type: "line", color: "red" }} background={{ color: "black" }}>
                <text>Overlay</text>
            </box>
        </screen>
        </>
    )
}

TUI.run((error) => {
    console.error(error);
});


console.log("Exiting...");
