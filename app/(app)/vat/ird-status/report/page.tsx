import { redirect } from "next/navigation";

/** The report moved to its own tab. */
export default function OldIrdReportPage() {
  redirect("/vat/ird-report");
}
