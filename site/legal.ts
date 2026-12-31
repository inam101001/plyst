// The legal pages, in English. {operator}, {address} and {email} are filled in when the site is
// built, so that nobody's details stand in this repository.

export type Block = string | string[];
export type Page = { title: string; updated: string; sections: { heading: string; blocks: Block[] }[] };

const updated = "31 December 2026";

export const legal: Record<"impressum" | "privacy" | "terms", Page> = {
  impressum: {
    title: "Impressum (legal notice)",
    updated,
    sections: [
      {
        heading: "Information under § 5 DDG",
        blocks: ["{operator}", "{address}", "Email: {email}", "plyst is run by an individual, not a company."],
      },
      {
        heading: "Responsible for the content",
        blocks: ["Responsible for the content of this website under § 18 (2) MStV: {operator}, at the address above."],
      },
      {
        heading: "Consumer disputes",
        blocks: ["We are neither obliged nor willing to take part in dispute proceedings before a consumer arbitration board."],
      },
      {
        heading: "Links",
        blocks: ["This website links to other websites. Their operators are responsible for their content. If we learn that a linked page breaks the law, we remove the link."],
      },
    ],
  },
  privacy: {
    title: "Privacy policy",
    updated,
    sections: [
      {
        heading: "Who is responsible",
        blocks: ["{operator}, {address}. Email: {email}.", "This policy covers this website and the plyst app."],
      },
      {
        heading: "This website",
        blocks: [
          "This website sets no cookies, runs no scripts and does no tracking. It loads no fonts or pictures from other companies.",
          "It is hosted by GitHub (GitHub Pages). To deliver a page or a download, GitHub receives your IP address, the time, the page or file asked for and details your browser sends, and may keep them in its logs. GitHub is a company in the United States. Data sent there is protected by appropriate safeguards, such as an adequacy decision of the European Commission or its Standard Contractual Clauses. The legal basis is our legitimate interest in offering the website and the downloads safely (Art. 6(1)(f) GDPR). GitHub's own privacy statement is at docs.github.com.",
        ],
      },
      {
        heading: "The app keeps your data on your computer",
        blocks: [
          "Your CV, applications, documents, notes, contacts and settings are stored on your computer. Backups go to the folder you choose; if a cloud service syncs that folder, its terms apply to the copy.",
          "plyst has no account and no server, and the people who make plyst receive no data from the app.",
        ],
      },
      {
        heading: "Your AI company",
        blocks: [
          "If you use an AI, your CV, job ads, applications, notes, rules and messages go from your computer to the company you chose: Anthropic (Claude), OpenAI (ChatGPT), Google or xAI (Grok). That company handles them under your own account and its privacy policy. It may be outside the European Union, for example in the United States.",
          "plyst asks before a second company receives your CV. When your AI reads a CV file, it gets the whole text of that file. When it writes a CV or a letter, plyst leaves out your date of birth and nationality. You can use plyst without any AI.",
        ],
      },
      {
        heading: "Job searches",
        blocks: [
          "To find jobs, your computer asks public job services, employers' websites and job systems, and in some cases stellenonline.de, directly. It downloads an open daily job file from storage.stapply.ai and lists of employers from GitHub. These services see your IP address. A question sent to a job service carries the job title you search for, its other names and the countries you chose, and, if you say you speak little German, the word “Englisch” for jobs in German-speaking countries. It does not carry your CV or your name.",
        ],
      },
      {
        heading: "Your rights",
        blocks: [
          "Under the GDPR you can ask what data we hold about you, have it corrected or deleted, have its use limited, object to its use and receive a copy. Write to {email}.",
          "You can also complain to a data protection authority, for example the one where you live.",
        ],
      },
      {
        heading: "If you write to us",
        blocks: ["If you send an email or open a public report on GitHub, we use what you send to answer you. The legal basis is our legitimate interest in answering you (Art. 6(1)(f) GDPR). We keep an email as long as we need it to deal with your request, and longer only where the law requires it. A report on GitHub can be read by everyone."],
      },
    ],
  },
  terms: {
    title: "Terms of use",
    updated,
    sections: [
      {
        heading: "What these terms cover",
        blocks: ["These terms apply to the plyst app and to this website, which are run by {operator}. By installing or using plyst you agree to them."],
      },
      {
        heading: "plyst",
        blocks: [
          "plyst is a free desktop app that helps with a job search. It is open source under the GNU AGPL 3.0. Nothing in these terms limits the rights that licence gives you.",
          "plyst may change, or stop being offered.",
        ],
      },
      {
        heading: "Your AI account",
        blocks: [
          "plyst works through an account you hold with an AI company. You are responsible for that account: for having the right to use it this way, for following that company's terms and usage rules, and for any charges and limits it applies.",
          "These companies can change their rules, limit or close access without notice. Then plyst may stop working with them.",
        ],
      },
      {
        heading: "AI output can be wrong",
        blocks: [
          "What an AI writes or says can be wrong or made up. Check every fact before you rely on it or send it.",
          "You are responsible for what you send to an employer and for how you use the results. plyst does not promise interviews or job offers.",
        ],
      },
      {
        heading: "Job ads",
        blocks: ["Job ads come from others. They can be wrong, out of date or closed. Check an ad at its source."],
      },
      {
        heading: "Acceptable use",
        blocks: ["Do not use plyst or this website to:", ["break the law or infringe anyone's rights;", "send spam or messages people did not ask for;", "break the terms of the services plyst connects to."]],
      },
      {
        heading: "Warranty and liability",
        blocks: [
          "plyst is free and provided as it is, without any warranty, as far as the law allows.",
          "We are liable for harm caused on purpose or by gross negligence, for injury to life, body or health, and wherever the law does not allow liability to be excluded. Otherwise we are not liable. Your rights as a consumer under mandatory law remain.",
        ],
      },
      {
        heading: "Changes and law",
        blocks: [
          "New versions of these terms are published here with a new date.",
          "German law applies. Mandatory consumer protection in the country where you live remains.",
        ],
      },
      {
        heading: "Contact",
        blocks: ["{email}"],
      },
    ],
  },
};
