import Link from "next/link";
import { DemoBanner } from "@/components/Gate";
import { PromiseForm } from "@/components/PromiseForm";
import { Badge, PageHead } from "@/components/ui";
import { currentUid } from "@/lib/auth";
import { getOwner, isDemo, listPets, listPromises } from "@/lib/repo";
import { fmtDate } from "@/lib/time";

export const metadata = { title: "飼養承諾書" };

export const dynamic = "force-dynamic";

/** 飼養承諾書：養之前（或剛接回家）把「照顧一輩子」寫下來，先想好緊急照顧人和備案。不用登入也能簽、能列印。 */
export default async function PromisePage({ searchParams }: { searchParams: Promise<{ pet?: string }> }) {
  const uid = await currentUid();
  const [owner, pets, promises] = uid ? await Promise.all([getOwner(uid), listPets(uid), listPromises(uid)]) : [null, [], []];
  const alive = pets.filter((p) => p.status === "在世").map((p) => ({ id: p.id, name: p.name }));
  const { pet } = await searchParams;
  return (
    <>
      {uid && <DemoBanner uid={uid} />}
      <PageHead title="飼養承諾書" sub="養貓狗是十幾年的承諾。把它寫下來、簽上名字，再先想好「我臨時不能照顧時，誰接手」。研究和收容所的經驗都指出，事先有備案的人，遇到變動時更不容易放棄。" />
      {promises.length > 0 && (
        <section className="card stack" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: 0 }}>你簽過的承諾</h2>
          <div className="list">
            {promises.map((p) => (
              <Link className="item" key={p.id} href={`/promise/${p.id}`}>
                <div className="grow"><b>{p.petName}</b>　<span className="small muted">{fmtDate(p.at)} 簽署</span></div>
                {pets.some((x) => x.id === p.petId && x.status === "已離開")
                  ? <Badge tone="good">陪牠走完了</Badge>
                  : <Badge tone={p.backup?.agreed ? "good" : "warn"}>{p.backup?.agreed ? "有緊急照顧人" : p.backup ? `還沒問過${p.backup.name}` : "還缺緊急照顧人"}</Badge>}
              </Link>
            ))}
          </div>
        </section>
      )}
      <PromiseForm pets={alive} signerName={owner && !isDemo(owner.uid) ? owner.displayName : ""} initialPet={pet} canSave={Boolean(uid && !isDemo(uid))} demo={Boolean(uid && isDemo(uid))} />
    </>
  );
}
