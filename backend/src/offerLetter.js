// Offer letter template: the clinic's standard letter, written as plain text with {{placeholders}}.
// The admin can edit it, or replace it completely, in the app. Every letter is made from it and saved as a snapshot.
//
// Writing rules (kept very small on purpose):
//   {{name}}            a value from the form (shown in bold)
//   # Heading           centred heading
//   ## Heading          numbered heading (1., 2., 3. ... restarts after every "# Heading")
//   - item / "  - sub"  bullet / sub-bullet
//   {{duties}}          alone on a line: becomes the list of duties
//   ---                 start a new page
//   [[line]]            a signature line (put your name under it)
//   [[dateline]]        a Date: __ / __ / ____ line
//   [[initials]]        (no longer used: initials were removed from every page)
//   [[gap]]             a blank space
//   **text**            bold
//   [[if retention]] ... [[/if]]   keep these lines only when that value is filled in

export const PLACEHOLDERS = [
  ["name", "Staff name"], ["role", "Job role"], ["address", "Address"],
  ["date", "Letter date"], ["joining_date", "Joining date"], ["gross", "Gross salary"], ["net", "Net salary"],
  ["retention", "Retention bonus"], ["payout_day", "Salary day"], ["probation", "Probation (months)"], ["hours", "Working hours"], ["duties", "Duties list"],
];

export const DEFAULT_TEMPLATE = `Dr. Nishita's Clinic for Skin, Hair & Aesthetics
Sowbhagya Abode, Road No. 7,
Beside Iran Embassy,
Banjara Hills, Hyderabad - 500034

Date: {{date}}

{{name}}
{{address}}

Dear {{name}},

We are pleased to formally offer you the position of {{role}} at Dr. Nishita's Clinic for Skin, Hair & Aesthetics, with effect from {{joining_date}}, being your actual date of joining.

**Offer Details:**
- Job Title: {{role}}
- Working Hours / Shift Timings: 9:30 AM to 7:00 PM (Monday to Saturday)
- Salary Components:
  - Salary: {{gross}} per month (gross)
  - Net Monthly Salary: {{net}} per month
[[if retention]]  - Retention Bonus: {{retention}} per month, payable in two equal instalments along with your 13th and 14th month salary, subject to completion of 12 months of continuous, active service
[[/if]]- Salary Payout Date: {{payout_day}} of each month
- Joining Date: {{joining_date}}
- Probation Period: {{probation}} months

**Job Responsibilities:**
As a {{role}}, your primary responsibilities will include:
{{duties}}

Your employment is subject to the terms and conditions set out in the **Annexure: Terms and Conditions of Employment**, which forms an integral part of this offer letter. By accepting this offer, you agree to be bound by all terms contained therein. The clinic will comply with all applicable labour laws and statutory requirements.

Please review this offer letter and the attached annexure carefully. If you agree to the terms, kindly sign and return a copy of this letter to confirm your acceptance of the employment terms, effective from your actual date of joining, {{joining_date}}.

We look forward to your continued contribution and association with our team.

Sincerely,
[[line]]
**Dr. Nishita Ranka**
Authorised Signatory
Dr. Nishita's Clinic for Skin, Hair & Aesthetics


**ACKNOWLEDGEMENT AND ACCEPTANCE**
I, {{name}}, accept the offer for the position of {{role}} at Dr. Nishita's Clinic for Skin, Hair & Aesthetics. I confirm that I have read, understood, and agree to be bound by all terms and conditions set out in this offer letter and the Annexure.

Joining Date: {{joining_date}}
[[line]]
Employee Signature
[[dateline]]

---

# ANNEXURE: TERMS AND CONDITIONS OF EMPLOYMENT

## Employment Duration and Probation
Your employment commences on {{joining_date}}. You are subject to a probation period of {{probation}} months from the date of joining. The Employer reserves the right to terminate your employment during or at the end of the probation period if your performance is deemed unsatisfactory.

## Working Hours
Your standard working hours are 9:30 AM to 7:00 PM (Monday to Saturday), which includes a 30-minute lunch break. Shift timings are subject to change based on the clinic's operational needs.

## Paid Time Off and Leave
You are entitled to 12 days of paid time off (PTO) per year, accruing at 1 day per month. PTO may be used for vacation, illness, or family emergencies and must be utilised within the calendar year, it cannot be carried forward. You must provide at least 2 weeks' written notice for planned leave. In genuine emergencies, you must inform management at the earliest possible time. Documentary evidence may be required.

To ensure smooth clinic operations, multiple team members from the same department (Front Desk, Pharmacy, Therapists) may not take leave simultaneously unless explicitly approved by management. Any leave taken without prior approval will be treated as unauthorised absence and will result in salary deduction equivalent to 2 days' pay per day of absence. Repeated violations will result in disciplinary action, including potential termination.

Employees who maintain full attendance for the month (without late marks, unplanned leave, or attendance violations) are eligible for a Full Attendance Bonus, which will be paid out for that month.

[[if retention]]## Retention Bonus
In addition to your net monthly salary payable, you will be eligible for a Retention Bonus of {{retention}} per month, which forms part of your total gross monthly compensation and has been factored into the overall terms of this offer. The Retention Bonus will be payable in two equal instalments, the first along with your 13th month salary and the second along with your 14th month salary, subject to completion of 12 months of continuous, active service from your date of joining. This bonus does not accrue on a pro-rata basis, and each instalment is payable only if you are in active employment with the organisation on the respective payment date. The bonus amount may be revised in the event of a salary increase, at management's discretion.

[[/if]]## Attendance and Punctuality
You must clock in and out daily using the clinic's attendance system by taking an entry photo upon arrival and an exit photo before departure. Failure to comply will result in warnings and salary deductions. If you arrive late, a fine will be deducted calculated as: Hourly Rate × Hours/Minutes Late. All staff must report 30 minutes early on Mondays. Late arrival on Mondays will attract an increased penalty.

## Termination
__For Cause:__ The Employer may terminate your employment immediately without notice or compensation for cause, including but not limited to dishonesty, fraud, theft, gross misconduct, insubordination, repeated failure to perform duties, breach of confidentiality obligations, or violation of non-compete or non-solicitation obligations.

__By Employee:__ If you wish to resign, you must provide 2 months' written notice.[[if retention]] If you fail to provide the required notice, you will forfeit any instalment of the Retention Bonus not yet paid and will be required to reimburse the Employer for expenses incurred due to your early departure.[[/if]]

__By Employer:__ If the Employer terminates your employment without cause, you will receive 1 month's notice or salary in lieu thereof.

__Exit Formalities:__ Upon termination or resignation, you must complete all exit formalities, return all clinic property, and delete all clinic-related information from personal devices (including WhatsApp conversations, patient data, photographs, and documents). Your relieving letter and final settlement will be issued only after satisfactory completion of exit formalities.

## Confidentiality and Data Protection
During your employment and after termination, you must maintain strict confidentiality regarding all sensitive information, including patient information (names, contact details, medical histories, treatment records, photographs, and personal data), patient lists and databases, treatment protocols (clinical procedures, methodologies, product usage protocols, and service delivery processes), pricing information (service pricing, package rates, discount structures, and promotional strategies), business information (financial data, supplier relationships, vendor contracts, operational practices, and business strategies), and employee information (compensation and bonuses).

You must not disclose, use, copy, or permit access to any confidential information for personal gain or any purpose other than performing your duties for the clinic. This obligation continues indefinitely after the termination of your employment.

All patient records, treatment notes, photographs, data, and any other work-related materials created or accessed during your employment are the exclusive property of the Employer. You must maintain all such materials confidentially, return all physical and electronic materials to the Employer upon termination, not retain copies or reproductions, and not access the Employer's facilities, systems, databases, or phone systems after your employment ends.

Any clinic-related information stored on your personal devices (including patient contact information, photographs, WhatsApp conversations, or documents) remains confidential and is the property of the clinic. Upon termination, you must delete all such information from your personal devices.

## Protection of Clinic Reputation
You agree not to engage in any conduct that could harm or damage the reputation of Dr. Nishita's Clinic, its staff, or its services, whether during or after your employment, including making disparaging statements, posting negative content on social media or review platforms, or engaging in any activity that could undermine patient trust or the clinic's professional standing.

## Non-Compete
During your employment and for a period of 2 months after termination, you agree not to engage in or accept employment with any competing business providing dermatology, aesthetic, or hair treatment services within a 5 km radius of Dr. Nishita's Clinic.

## Non-Solicitation
During your employment and for 2 months following termination, you agree not to solicit, divert, or attempt to engage any patient of Dr. Nishita's Clinic, solicit or encourage any employee, consultant, or contractor of the clinic to leave their employment, or interfere with the clinic's relationships with suppliers, vendors, or business partners.

## Consequences of Breach
Breach of confidentiality, non-compete, or non-solicitation obligations may result in immediate termination of employment, withholding of pending payments (including [[if retention]]any unpaid instalment of the Retention Bonus and [[/if]]relieving documents), and legal action for damages and injunctive relief.

## Grooming and Professional Appearance
You must maintain a clean, professional appearance at all times, including neat and tied hair, clean and polished shoes, fresh and ironed clinic uniform, minimal jewellery, and no strong perfumes. You will receive 3 uniforms per year, which must be worn daily and kept in good condition. Lost or damaged uniforms must be replaced at your cost. Failure to comply with grooming standards may result in fines or salary deductions.

The organisation provides uniforms and job-related training as part of employment. If you resign, leave the organisation without serving the required notice period, abandon employment, or are terminated due to proven misconduct before completing 12 months of continuous service, the organisation reserves the right to recover the reasonable, actual, and documented costs of uniforms and specifically agreed recoverable training expenses, subject to applicable law. Any legally permissible recovery may be adjusted against your full and final settlement, with an itemised statement of deductions provided to you.

## Behaviour and Professional Conduct
You are expected to maintain professional and respectful conduct at all times, including courteous interaction with patients, colleagues, and supervisors, no gossip, arguments, or negativity in the workplace, prompt communication with management regarding absences or delays, and attendance at all mandatory meetings and training sessions. Violations may result in written warnings, salary deductions, suspension, or termination.

## General Workplace Rules
Personal mobile phone use is restricted during working hours. Eating is permitted only in designated areas. Smoking, alcohol, and drug use are strictly prohibited on clinic premises. Personal issues must not affect patient care or workplace conduct.

## Compliance with Laws and Jurisdiction
The Employer will comply with all applicable labour and employment laws. You agree to comply with all clinic policies and applicable laws. Any disputes arising from this employment will be subject to the exclusive jurisdiction of courts in Hyderabad, Telangana.
`;

const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"));
// Dates in the letter are written like 22nd June 2026 (the ^^nd^^ marks the small raised letters)
export function longDate(d) {
  const x = d ? new Date(d + "T00:00:00Z") : new Date(Date.now() + 19800000);
  if (Number.isNaN(x.getTime())) return String(d || "");
  const n = x.getUTCDate();
  return `${String(n).padStart(2, "0")}^^${ord(n).replace(/^\d+/, "")}^^ ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][x.getUTCMonth()]} ${x.getUTCFullYear()}`;
}
const num = (v) => Number(String(v ?? "").replace(/[^\d.]/g, "")) || 0;
const rupee = (n) => "₹ " + Number(n).toLocaleString("en-IN");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Turns what the admin typed in the form into the values the template uses.
export function valuesFrom(d = {}) {
  const gross = num(d.gross ?? d.salaryText), ret = num(d.retention ?? d.retained);
  const day = String(d.payoutDay || "10").replace(/\D/g, "") || "10";
  return {
    name: String(d.candidateName || "").trim(), role: String(d.roleTitle || "").trim(), department: String(d.department || "").trim(),
    address: String(d.address || "").trim(), date: longDate(d.letterDate || ""), joining_date: d.startDate ? longDate(d.startDate) : "[to be confirmed]",
    gross: gross ? rupee(gross) : String(d.salaryText || "[to be confirmed]"), net: gross ? rupee(gross - ret) : "[to be confirmed]",
    retention: ret ? rupee(ret) : "", payout_day: ord(Number(day)), probation: String(num(d.probation) || 3),
    hours: String(d.hours || "").trim() || "9:30 AM to 7:00 PM (Monday to Saturday)", duties: String(d.duties || "").trim(),
  };
}
export const DEFAULT_DUTIES = ["Carry out the duties of the role with care and professionalism, according to clinic protocols", "Assist with patient consultations and provide excellent customer service", "Keep accurate records and maintain a clean, professional environment", "Any other duties as assigned by Dr. Nishita Ranka or authorised supervisors"];

// The template with this person's details already put in (still in the simple writing format), so it can be edited for just this one person.
export function expandTemplate(template, data) {
  const v = valuesFrom(data);
  let t = String(template || "").replace(/\r/g, "");
  t = t.replace(/\[\[if (\w+)\]\]([\s\S]*?)\[\[\/if\]\]/g, (_, k, inner) => (v[k] ? inner : ""));
  const dutyList = (v.duties ? v.duties.split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean) : DEFAULT_DUTIES);
  const out = [];
  for (const raw of t.split("\n")) { if (raw.trim() === "{{duties}}") dutyList.forEach((x) => out.push("- " + x)); else out.push(raw); }
  return out.join("\n").replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] ? (["address", "date"].includes(k) ? v[k] : `**${v[k]}**`) : "")).replace(/\n{3,}/g, "\n\n");
}

// Fills the template. Returns plain text (for copy / search) and finished HTML with the letterhead on every page.
export function renderLetter(template, data) {
  const v = valuesFrom(data);
  let t = String(template || "").replace(/\r/g, "");
  t = t.replace(/\[\[if (\w+)\]\]([\s\S]*?)\[\[\/if\]\]/g, (_, k, inner) => (v[k] ? inner : ""));
  const dutyList = (v.duties ? v.duties.split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean) : DEFAULT_DUTIES);
  const lines = [];
  for (const raw of t.split("\n")) {
    if (raw.trim() === "{{duties}}") dutyList.forEach((x) => lines.push("- " + x)); else lines.push(raw);
  }
  const fill = (s, bold) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] ? (bold && !["address", "date"].includes(k) ? `\u0001${v[k]}\u0002` : v[k]) : ""));
  const text = lines.filter((l) => l.trim() !== "[[initials]]").map((l) => (/^\[\[(gap|line)\]\]$/.test(l.trim()) ? "" : l.trim() === "[[dateline]]" ? "Date:  ____ / ____ / ________" : fill(l, false))).join("\n").replace(/\n{3,}/g, "\n\n").replace(/\*\*|__|\^\^/g, "").trim();

  let html = "", sec = 0, list = null, para = [];
  const inline = (s) => esc(fill(s, true)).replace(/\n/g, "<br>").replace(/\u0001/g, "<b>").replace(/\u0002/g, "</b>").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/__(.+?)__/g, "<u>$1</u>").replace(/\^\^(.+?)\^\^/g, "<sup>$1</sup>");
  const flushPara = () => { if (para.length) { html += `<p>${para.map(inline).join("<br>")}</p>`; para = []; } };
  const flushList = () => { if (list) { html += list.map((it) => `<li>${inline(it.t)}${it.sub.length ? `<ul class="s">${it.sub.map((s) => `<li>${inline(s)}</li>`).join("")}</ul>` : ""}</li>`).join("").replace(/^/, "<ul>") + "</ul>"; list = null; } };
  for (const raw of lines) {
    if (raw.trim() === "[[initials]]") continue;
    if (raw.trim() === "[[line]]") { flushPara(); flushList(); html += '<div class="sig"></div>'; continue; }
    if (raw.trim() === "[[dateline]]") { flushPara(); flushList(); html += "<p>Date: ____ / ____ / ________</p>"; continue; }
    if (raw.trim() === "[[gap]]") { flushPara(); flushList(); html += '<div style="height:38px"></div>'; continue; }
    if (/^\s*$/.test(fill(raw, false)) && !/^---$/.test(raw.trim())) { flushPara(); flushList(); continue; }
    if (raw.trim() === "---") { flushPara(); flushList(); html += '<div class="pb"></div>'; continue; }
    let m;
    if ((m = raw.match(/^# (.+)/))) { flushPara(); flushList(); sec = 0; html += `<h1>${inline(m[1])}</h1>`; continue; }
    if ((m = raw.match(/^## (.+)/))) { flushPara(); flushList(); sec++; html += `<h2>${sec}. ${inline(m[1])}</h2>`; continue; }
    if ((m = raw.match(/^ {2,}- (.*)/))) { if (list?.length) { if (fill(m[1], false).trim()) list[list.length - 1].sub.push(m[1]); } continue; }
    if ((m = raw.match(/^- (.*)/))) { flushPara(); (list ||= []).push({ t: m[1], sub: [] }); continue; }
    flushList(); para.push(raw);
  }
  flushPara(); flushList();
  const doc = `<!doctype html><html><head><meta charset="utf-8"><title>Offer letter</title><style>
@page{size:A4;margin:14mm 16mm 16mm}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#1a1a1a;font-family:"Times New Roman",Times,Georgia,serif;font-size:12pt;line-height:1.55}
table.pg{width:100%;border-collapse:collapse}
table.pg td{padding:0}
.lh{display:block;width:78%;margin:0 auto 14px}
.wrap{padding:0 4px}
p{margin:0 0 11px;text-align:justify}
ul{margin:4px 0 11px;padding-left:26px} li{margin:0 0 5px} ul.s{margin:4px 0 2px;list-style:circle}
h1{font-size:13pt;text-align:center;text-decoration:underline;margin:4px 0 16px}
h2{font-size:12pt;margin:16px 0 6px;break-after:avoid}
.pb{break-after:page;height:0}
.sig{border-bottom:1px solid #222;width:260px;height:46px;margin:0 0 4px}
p,li{orphans:3;widows:3}
.ini{position:fixed;bottom:0;left:0;right:0;font-size:9pt;color:#555;text-align:left;border-top:1px solid #bbb;padding-top:3px}
@media screen{.ini{position:static;margin-top:14px}body{padding:18px;max-width:820px;margin:0 auto;box-shadow:0 0 0 1px #eee}}
</style></head><body><table class="pg"><thead><tr><td><img class="lh" src="__LH__" alt="Dr. Nishita's Clinic"></td></tr></thead><tbody><tr><td><div class="wrap">${html}</div></td></tr></tbody></table></body></html>`;
  return { text, html: doc };
}

export const SAMPLE = { candidateName: "Gracy Thaimei", roleTitle: "Therapist", department: "Therapy", address: "Gangluan-IV, Luwanglong Khullen,\nTamenglong, Manipur - 795126", gross: "22000", retention: "2000", startDate: "2026-09-02", payoutDay: "10", probation: "3", hours: "9:30 AM to 7:00 PM (Monday to Saturday)", duties: "" };
