/** JSON to put inside a <script> tag. A "<" in the data can't then end the tag. */
export const jsonForScript = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
