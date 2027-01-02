/** When the terms of a licence app, or the general terms they add to, last changed. A new date asks everyone who downloads to accept them again. */
export const TERMS_DATE = "2027-01-02";
export const termsDateText = new Date(TERMS_DATE).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** What "Accept and download" leads to. `base` is where the app's pages are. */
export const downloadLink = (base: string) => `${base}/download?accept=${TERMS_DATE}`;
export const hasAccepted = (url: string) => new URL(url).searchParams.get("accept") === TERMS_DATE;
