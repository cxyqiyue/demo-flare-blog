import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import theme from "@theme";
import { sessionQueryIdentity } from "@/features/auth/session-query-cache";
import { useFriendLinkSubmitForm } from "@/features/friend-links/hooks/use-friend-link-submit-form";
import { myFriendLinksQuery } from "@/features/friend-links/queries";
import { authClient } from "@/lib/auth/auth.client";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_user/submit-friend-link")({
  ssr: false,
  component: SubmitFriendLinkRoute,
  loader: async () => {
    return {
      title: m.friend_link_submit_title(),
    };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.title,
      },
    ],
  }),
});

function SubmitFriendLinkRoute() {
  const { data: session, isPending } = authClient.useSession();
  const user = isPending ? undefined : session?.user;
  const viewer = sessionQueryIdentity(user);
  const { data: myLinks } = useQuery(myFriendLinksQuery(viewer));
  const form = useFriendLinkSubmitForm(user?.email, viewer);

  if (!user) {
    return null;
  }

  return <theme.SubmitFriendLinkPage myLinks={myLinks ?? []} form={form} />;
}
