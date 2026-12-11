import Link from "next/link";

/** Congress | Maryland General Assembly, above both legislator directories. */
export default function LegislatureSwitch({ current }: { current: "congress" | "maryland" }) {
  return (
    <div className="seg legislature-switch" role="group" aria-label="Legislature">
      <Link href="/legislators" className={current === "congress" ? "is-on" : ""} aria-current={current === "congress" ? "page" : undefined}>Congress</Link>
      <Link href="/legislators/maryland" className={current === "maryland" ? "is-on" : ""} aria-current={current === "maryland" ? "page" : undefined}>Maryland General Assembly</Link>
    </div>
  );
}
