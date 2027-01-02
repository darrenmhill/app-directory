import type { Metadata } from "next";
import { pageMetadata } from "../apps/inziteaudio/metadata";

const page = pageMetadata({
  title: "Your InziteAudio partner page",
  description: "Your code, your sales and what you have earned, in one place.",
  path: "/partner",
  share: "share-partner.jpg",
  shareAlt: "InziteAudio partner page: your code, your sales and what you have earned",
});

/**
 * Of every partner's page alike: a preview must tell nobody whose it is, nor its secret address,
 * which only the partner has.
 */
export const partnerMetadata: Metadata = { ...page, alternates: undefined, robots: { index: false, follow: false } };
