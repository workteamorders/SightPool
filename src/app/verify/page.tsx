import type { Metadata } from "next";
import { SightLine } from "@/components/ui/sightline";
import { VerifyView } from "@/components/verify/verify-view";

export const metadata: Metadata = {
  title: "Check a disclosure package",
  description: "Open a disclosure package in your browser and see whether it is consistent. Nothing is uploaded.",
};

export default function Page() {
  return (
    <article className="mx-auto flex max-w-content flex-col gap-8 px-gutter pt-12">
      <SightLine as="div">Check</SightLine>
      <header className="flex flex-col gap-4">
        <h1 className="text-44 font-semibold">Check a disclosure package</h1>
        <p className="text-20 text-muted prose-measure">Open a package someone sent you, or one you prepared, and see whether it is consistent. It runs in your browser: the file is not uploaded.</p>
      </header>
      <VerifyView />
    </article>
  );
}
