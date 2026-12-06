import { LEASING_PROOF_STATS } from "@/lib/proof-stats";
import { MarketingCta, MarketingFooter, MarketingHeader, ProofStats } from "./marketing-chrome";

// S859h: the shared layout for /compare pages (SingleKey, TenantCloud). Same
// look as /compare/showinghero. Every "them" line must be on the page named in
// sourceNote, read on the date given; never state what their page does not.

export type CompareRow = { topic: string; us: string; them: string };

export function ComparePage(props: {
  them: string;
  eyebrow: string;
  title: string;
  intro: string;
  rows: readonly CompareRow[];
  sourceNote: string;
  fit: readonly string[];
}) {
  return (
    <div className="min-h-screen bg-white text-[#15211d]">
      <MarketingHeader active="compare" />
      <main>
        <section className="border-b border-[#d9e1dc] bg-gradient-to-b from-white to-[#edf5f0]/90">
          <div className="mx-auto w-[min(920px,calc(100%-32px))] pb-12 pt-16">
            <p className="mb-4 text-[0.79rem] font-extrabold uppercase tracking-[0.08em] text-[#16756a]">
              {props.eyebrow}
            </p>
            <h1 className="mb-[18px] max-w-[24ch] text-[clamp(2.1rem,4.4vw,3.2rem)] font-extrabold leading-[1.05] tracking-tight">
              {props.title}
            </h1>
            <p className="max-w-[58ch] text-[clamp(1.04rem,1.6vw,1.2rem)] leading-relaxed text-[#384a42]">{props.intro}</p>
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(1000px,calc(100%-32px))]">
            <div className="hidden overflow-hidden rounded-lg border border-[#d9e1dc] md:block">
              <table className="w-full border-collapse text-left text-[0.92rem]">
                <thead className="bg-[#f4f7f5] text-[#15211d]">
                  <tr>
                    <th className="w-[22%] px-4 py-3 font-bold"> </th>
                    <th className="w-[39%] px-4 py-3 font-extrabold">Vacantless</th>
                    <th className="w-[39%] px-4 py-3 font-extrabold">{props.them}</th>
                  </tr>
                </thead>
                <tbody>
                  {props.rows.map((r) => (
                    <tr key={r.topic} className="border-t border-[#d9e1dc] align-top">
                      <th className="px-4 py-3 font-bold text-[#273832]">{r.topic}</th>
                      <td className="px-4 py-3 leading-snug text-[#15211d]">{r.us}</td>
                      <td className="px-4 py-3 leading-snug text-[#59655f]">{r.them}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-3 md:hidden">
              {props.rows.map((r) => (
                <div key={r.topic} className="rounded-lg border border-[#d9e1dc] p-4">
                  <p className="mb-2 font-extrabold">{r.topic}</p>
                  <p className="text-[0.9rem] leading-snug">
                    <b>Vacantless:</b> {r.us}
                  </p>
                  <p className="mt-1.5 text-[0.9rem] leading-snug text-[#59655f]">
                    <b>{props.them}:</b> {r.them}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[0.8rem] leading-relaxed text-[#59655f]">{props.sourceNote}</p>
          </div>
        </section>

        <section className="border-y border-[#d9e1dc] bg-[#f4f7f5] py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-3 text-[1.5rem] font-extrabold tracking-tight">Which one fits you</h2>
            {props.fit.map((p) => (
              <p key={p} className="mb-4 max-w-[64ch] leading-relaxed text-[#384a42] last:mb-0">
                {p}
              </p>
            ))}
          </div>
        </section>

        <section className="py-14">
          <div className="mx-auto w-[min(920px,calc(100%-32px))]">
            <h2 className="mb-1 text-[1.5rem] font-extrabold tracking-tight">Run for our launch partner first</h2>
            <p className="max-w-[64ch] leading-relaxed text-[#384a42]">
              Vacantless has run the leasing for a rental portfolio in Windsor, Ontario, since May 2026. Our founder is a partner in the company that owns it.
            </p>
            <ProofStats stats={LEASING_PROOF_STATS} />
          </div>
        </section>

        <MarketingCta title="See it on your own rental." body="Free for one rental. Paid plans from CA$29 a month. No card to start." />
      </main>
      <MarketingFooter />
    </div>
  );
}
