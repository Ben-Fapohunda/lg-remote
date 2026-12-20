import { Key } from "../components";
import type { Tv } from "../tv/useTv";

const NUMS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "DASH", "0", "ASTERISK"];

interface Props {
  tv: Tv;
  onPowerOn: () => void;
}

export function VolCh({ tv }: { tv: Tv }) {
  return (
    <div className="pair">
      <div className="rocker">
        <Key repeat onFire={() => tv.button("VOLUMEUP")}>＋</Key>
        <div className="lbl">VOL</div>
        <Key repeat onFire={() => tv.button("VOLUMEDOWN")}>－</Key>
      </div>
      <div className="rocker">
        <Key repeat onFire={() => tv.button("CHANNELUP")}>︿</Key>
        <div className="lbl">CH</div>
        <Key repeat onFire={() => tv.button("CHANNELDOWN")}>﹀</Key>
      </div>
    </div>
  );
}

export function RemoteTab({ tv, onPowerOn }: Props) {
  const b = (name: string) => () => tv.button(name);
  return (
    <>
      <div className="row c3">
        <Key className="red" onFire={() => window.confirm("Turn the TV off?") && tv.powerOff()}>Power off</Key>
        <Key onFire={onPowerOn}>Power on</Key>
        <Key onFire={b("MUTE")} label="Mute">🔇</Key>
      </div>

      <div className="dpad">
        <span />
        <Key onFire={b("UP")} label="Up">▲</Key>
        <span />
        <Key onFire={b("LEFT")} label="Left">◀</Key>
        <Key className="ok" onFire={b("ENTER")}>OK</Key>
        <Key onFire={b("RIGHT")} label="Right">▶</Key>
        <span />
        <Key onFire={b("DOWN")} label="Down">▼</Key>
        <span />
      </div>

      <div className="row c3">
        <Key onFire={b("BACK")}>← Back</Key>
        <Key onFire={b("HOME")}>⌂ Home</Key>
        <Key onFire={b("EXIT")}>Exit</Key>
      </div>

      <div style={{ margin: "12px 0" }}>
        <VolCh tv={tv} />
      </div>

      <div className="row c4">
        <Key onFire={b("MENU")}>Menu</Key>
        <Key onFire={b("INFO")}>Info</Key>
        <Key onFire={b("GUIDE")}>Guide</Key>
        <Key onFire={b("INPUT_HUB")}>Input</Key>
      </div>
      <div className="row c4">
        <Key onFire={b("REWIND")}>⏪</Key>
        <Key onFire={b("PLAY")}>▶</Key>
        <Key onFire={b("PAUSE")}>⏸</Key>
        <Key onFire={b("FASTFORWARD")}>⏩</Key>
      </div>
      <div className="row c4">
        <Key style={{ background: "#c0392b" }} onFire={b("RED")} label="Red" />
        <Key style={{ background: "#27ae60" }} onFire={b("GREEN")} label="Green" />
        <Key style={{ background: "#d4ac0d" }} onFire={b("YELLOW")} label="Yellow" />
        <Key style={{ background: "#2980b9" }} onFire={b("BLUE")} label="Blue" />
      </div>
      <div className="row c3">
        {NUMS.map((n) => (
          <Key key={n} className="num" onFire={b(n)}>
            {n === "DASH" ? "−" : n === "ASTERISK" ? "*" : n}
          </Key>
        ))}
      </div>
    </>
  );
}
