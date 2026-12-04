/** Only validated public provenance is embedded; no credentials or arbitrary env. */
export function getBuildProvenance(env: Record<string, string | undefined>) {
  const repository = env.GITHUB_REPOSITORY;
  const sha = env.GITHUB_SHA;
  return {
    repository:
      repository &&
      repository === repository.trim() &&
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/.test(
        repository,
      )
        ? repository
        : null,
    sha:
      sha && sha === sha.trim() && /^[a-f0-9]{40}$/i.test(sha)
        ? sha.toLowerCase()
        : null,
  };
}
