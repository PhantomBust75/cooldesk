import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy policy | CoolDesk",
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-6 py-12 text-sm leading-6 text-slate-700">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-slate-900">Privacy policy</h1>
        <p className="text-slate-500">Last updated 22 December 2026</p>
      </header>

      <p>
        CoolDesk is the job management system Tool Boy uses to run its AC service work: the office web app and the
        technician mobile app. This page explains what information CoolDesk keeps and why.
      </p>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">What we collect</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Staff, technician and dealer accounts: name, email address and role.</li>
          <li>Job details: customer name, phone number, address, the AC units serviced and payments collected.</li>
          <li>
            Technician location, only while a technician has started work in the mobile app, so the office can see
            where jobs stand.
          </li>
          <li>Photos technicians take on a job.</li>
          <li>A device token, so the apps can show notifications.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">Google Drive</h2>
        <p>
          Job photos are stored in Tool Boy&apos;s own Google Drive. CoolDesk asks Google only for permission to work
          with files CoolDesk creates there. It cannot see, read or change any other file in that Drive.
        </p>
        <p>
          CoolDesk uses this access only to save job photos and show them to Tool Boy&apos;s office staff. The data is
          not sold, not used for advertising and not shared with anyone else. CoolDesk&apos;s use of information
          received from Google APIs follows the{" "}
          <a
            className="text-slate-900 underline"
            href="https://developers.google.com/terms/api-services-user-data-policy"
          >
            Google API Services User Data Policy
          </a>
          , including its Limited Use requirements.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">Who can see it</h2>
        <p>
          Only Tool Boy&apos;s own users, according to their role. Technicians see their own jobs; dealers see their own
          jobs in the dealer portal. CoolDesk does not sell or rent personal information.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">Keeping and removing data</h2>
        <p>
          Records are kept while Tool Boy uses CoolDesk. To ask for information to be corrected or removed, or to
          disconnect Google Drive, contact us at the address below. Access to Google Drive can also be withdrawn at any
          time from the Google account&apos;s security settings.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-slate-900">Contact</h2>
        <p>
          <a className="text-slate-900 underline" href="mailto:toolboyworkspace@gmail.com">
            toolboyworkspace@gmail.com
          </a>
        </p>
      </section>
    </main>
  );
}
