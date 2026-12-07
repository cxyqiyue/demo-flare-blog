import {
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import theme from "@theme";
import type { JSONContent } from "@tiptap/react";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { sessionQuery } from "@/features/auth/queries";
import {
  createMomentFn,
  deleteMomentFn,
  updateMomentFn,
} from "@/features/moments/api/moments.admin.api";
import {
  getMomentPageFn,
  toggleMomentLikeFn,
} from "@/features/moments/api/moments.user.api";
import type {
  MomentDeleteReceipt,
  MomentUpdateReceipt,
} from "@/features/moments/moment-management";
import type { MomentLikeState } from "@/features/moments/moments.schema";
import {
  MOMENTS_KEYS,
  momentLikeStateQuery,
  publicMomentsPageQuery,
} from "@/features/moments/queries";
import { m } from "@/paraglide/messages";

const MOMENTS_PER_PAGE = 5;

const searchSchema = z.object({
  momentId: z.coerce.number().int().positive().optional().catch(undefined),
  page: z.coerce.number().int().min(1).optional().catch(undefined),
  highlightCommentId: z.coerce.number().optional(),
  rootId: z.coerce.number().int().positive().optional().catch(undefined),
});

export const Route = createFileRoute("/_public/moments")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({
    page: search.page ?? 1,
    momentId: search.momentId,
    highlightCommentId: search.highlightCommentId,
    rootId: search.rootId,
  }),
  component: MomentsPage,
  loader: async ({ context, deps }) => {
    if (deps.momentId) {
      const targetPage = await getMomentPageFn({ data: { id: deps.momentId } });
      if (targetPage && targetPage !== deps.page)
        throw redirect({
          to: "/moments",
          search: {
            momentId: deps.momentId,
            page: targetPage,
            highlightCommentId: deps.highlightCommentId,
            rootId: deps.rootId,
          },
          hash: deps.highlightCommentId
            ? `comment-${deps.highlightCommentId}`
            : `moment-${deps.momentId}`,
        });
    }
    const offset = (deps.page - 1) * MOMENTS_PER_PAGE;
    const pageData = await context.queryClient.ensureQueryData(
      publicMomentsPageQuery({ offset, limit: MOMENTS_PER_PAGE }),
    );
    const lastPage = Math.max(1, Math.ceil(pageData.total / MOMENTS_PER_PAGE));
    if (deps.page > lastPage)
      throw redirect({
        to: "/moments",
        search: { page: lastPage > 1 ? lastPage : undefined },
        replace: true,
      });

    return {
      title: m.moments_title(),
      description: m.moments_desc(),
    };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: loaderData?.title,
      },
      {
        name: "description",
        content: loaderData?.description,
      },
    ],
  }),
  pendingComponent: theme.MomentsPageSkeleton,
});

function MomentsPage() {
  const navigate = useNavigate({ from: Route.fullPath });
  const { page } = Route.useSearch();
  const currentPage = page ?? 1;
  const offset = (currentPage - 1) * MOMENTS_PER_PAGE;

  const { data: pageData } = useSuspenseQuery(
    publicMomentsPageQuery({ offset, limit: MOMENTS_PER_PAGE }),
  );
  const lastPage = Math.max(1, Math.ceil(pageData.total / MOMENTS_PER_PAGE));
  useEffect(() => {
    if (currentPage > lastPage) {
      void navigate({
        search: (previous: z.infer<typeof searchSchema>) => ({
          ...previous,
          page: lastPage > 1 ? lastPage : undefined,
        }),
        replace: true,
      });
    }
  }, [currentPage, lastPage, navigate]);
  const { data: session } = useQuery(sessionQuery);
  const user = session?.user;
  const isAdmin = user?.role === "admin" || user?.isSuperAdmin === true;
  const isSuperAdmin = user?.isSuperAdmin === true;
  const queryClient = useQueryClient();

  const likeQuery = momentLikeStateQuery(
    user?.id ?? null,
    pageData.items.map((item) => item.id),
  );
  const { data: likeState } = useQuery(likeQuery);
  const likedIds = new Set(user ? likeState?.likedIds : []);
  const moments = pageData.items.map((item) => ({
    ...item,
    isLiked: likedIds.has(item.id),
    likeCount:
      user && likeState
        ? (likeState.likeCounts[item.id] ?? item.likeCount)
        : item.likeCount,
  }));

  const onToggleLike = useCallback(
    async (momentId: number): Promise<boolean> => {
      if (!user || !likeState) return false;
      try {
        const result = await toggleMomentLikeFn({ data: { momentId } });
        if (result.error) {
          toast.error(m.moments_like_error());
          return false;
        }
        const { liked, likeCount } = result.data;
        // Cancel a pre-toggle read before committing its newer response. Both the
        // identity and page IDs are captured, so late responses cannot affect another user/page.
        await queryClient.cancelQueries({
          queryKey: likeQuery.queryKey,
          exact: true,
        });
        queryClient.setQueryData<MomentLikeState>(
          likeQuery.queryKey,
          (old) => ({
            likedIds: liked
              ? [...new Set([...(old?.likedIds ?? []), momentId])]
              : (old?.likedIds ?? []).filter((id) => id !== momentId),
            likeCounts: { ...old?.likeCounts, [momentId]: likeCount },
          }),
        );
        return true;
      } catch {
        toast.error(m.moments_like_error());
        return false;
      }
    },
    [queryClient, likeQuery.queryKey, user, likeState],
  );

  const onCreateMoment = useCallback(
    async (
      content: JSONContent,
      images: string[],
      videoUrl?: string | null,
    ): Promise<boolean> => {
      try {
        const result = await createMomentFn({
          data: {
            content,
            images,
            videoUrl,
          },
        });
        if (result.error) {
          toast.error(m.moments_create_error());
          return false;
        }
        // 服务端已在响应前同步轮换缓存 generation，这里立即 refetch
        // 即可拿到最新数据；成功后给出明确反馈
        await queryClient.refetchQueries({
          queryKey: MOMENTS_KEYS.publicPage,
        });
        toast.success(m.moments_create_success());
        return true;
      } catch {
        toast.error(m.moments_create_error());
        return false;
      }
    },
    [queryClient],
  );

  const onDeleteMoment = useCallback(
    async (id: number, saveToken: string): Promise<MomentDeleteReceipt> => {
      try {
        const result = await deleteMomentFn({ data: { id, saveToken } });
        if (result.error) {
          toast.error(m.moments_delete_error());
          return { deleted: false };
        }
        await queryClient.invalidateQueries({
          queryKey: MOMENTS_KEYS.publicPage,
          refetchType: "all",
        });
        toast.success(m.moments_delete_success());
        return { deleted: true };
      } catch {
        toast.error(m.moments_delete_error());
        return { deleted: false };
      }
    },
    [queryClient],
  );

  const onUpdateMoment = useCallback(
    async (
      id: number,
      content: JSONContent,
      images: string[],
      videoUrl: string | null,
      saveToken: string,
    ): Promise<MomentUpdateReceipt> => {
      try {
        const result = await updateMomentFn({
          data: { id, content, images, videoUrl, saveToken },
        });
        if (result.error || !result.data.saveToken?.trim()) {
          toast.error(m.moments_update_error());
          return { saved: false };
        }
        // 服务端已在响应前同步轮换缓存 generation，这里立即 refetch
        // 即可拿到最新数据；成功后给出明确反馈
        await queryClient.refetchQueries({
          queryKey: MOMENTS_KEYS.publicPage,
        });
        toast.success(m.moments_update_success());
        return { saved: true, saveToken: result.data.saveToken };
      } catch {
        toast.error(m.moments_update_error());
        return { saved: false };
      }
    },
    [queryClient],
  );

  const handlePageChange = (nextPage: number) => {
    navigate({
      search: { page: nextPage > 1 ? nextPage : undefined },
    });
  };

  return (
    <theme.MomentsPage
      moments={moments}
      isAdmin={isAdmin}
      isSuperAdmin={isSuperAdmin}
      currentUserId={user?.id ?? null}
      onToggleLike={onToggleLike}
      onCreateMoment={onCreateMoment}
      onUpdateMoment={onUpdateMoment}
      onDeleteMoment={onDeleteMoment}
      page={currentPage}
      pageSize={MOMENTS_PER_PAGE}
      total={pageData.total}
      hasPrevPage={pageData.hasPrevPage}
      hasNextPage={pageData.hasNextPage}
      onPageChange={handlePageChange}
    />
  );
}
