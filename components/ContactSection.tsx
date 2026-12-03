import { supportEmail } from '@/lib/contact';

// "Contact us" for the Privacy Policy and the Terms: questions, account or data requests (access, correction,
// deletion), and reports. Shows SUPPORT_EMAIL when it's set, and always the in-app feedback form.
export default function ContactSection({ heading = 'Contact us' }: { heading?: string }) {
  const email = supportEmail();
  return (
    <section id="contact" className="space-y-2 scroll-mt-24">
      <h2 className="font-semibold text-neutral-100">{heading}</h2>
      <p>
        Questions, a request about your data (to see, correct or delete it), or something to report? {email ? (
          <>Email us at <a href={`mailto:${email}`} className="underline">{email}</a>, or use </>
        ) : <>Use </>}
        the <a href="/next/feedback" className="underline">feedback form</a> in NEXT (you&apos;ll need to be logged in). For anything about your
        account, include the email address you signed up with. You can also delete your account yourself at any time
        from Settings.
      </p>
    </section>
  );
}
