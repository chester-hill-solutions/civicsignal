/** Display the version of a publication that predates recorded parser versions. */
export function publishedParserVersion(version: string): string {
  return version === 'legacy' ? 'unversioned' : version;
}
