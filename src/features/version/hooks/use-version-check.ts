import { useQuery } from "@tanstack/react-query";
import { updateCheckQuery } from "../queries";

/** Preload evidence in the dashboard without repeated manual-release prompts. */
export function useVersionCheck() {
  const { data: updateData } = useQuery(updateCheckQuery);
  return { updateData };
}
