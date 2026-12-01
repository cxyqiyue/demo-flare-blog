import type { JSONContent } from "@tiptap/react";
import { lazy, Suspense, useState } from "react";
import { collectImageUrls } from "@/features/moments/components/moment-editor-config";
import { MomentVideoField } from "@/features/moments/components/moment-video-field";
import { MomentVideoUrlSchema } from "@/features/moments/moments.schema";
import { m } from "@/paraglide/messages";

// TipTap 编辑器体积大，且仅在管理员展开发布框时挂载，按需加载
const MomentEditor = lazy(() =>
  import("@/features/moments/components/moment-editor").then((mod) => ({
    default: mod.MomentEditor,
  })),
);

interface MomentComposerProps {
  onCreate: (
    content: JSONContent,
    images: string[],
    videoUrl?: string | null,
  ) => Promise<boolean>;
}

export function MomentComposer({ onCreate }: MomentComposerProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");
  const [videoError, setVideoError] = useState(false);

  const handleSubmit = async (content: JSONContent): Promise<boolean> => {
    if (isSubmitting) return false;
    const parsed = MomentVideoUrlSchema.safeParse(videoUrl.trim() || null);
    setVideoError(!parsed.success);
    if (!parsed.success) return false;
    const images = collectImageUrls(content);
    if (content.content?.length === 0 && images.length === 0 && !parsed.data) {
      return false;
    }

    setIsSubmitting(true);
    try {
      return await onCreate(content, images, parsed.data);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fuwari-card-base p-6 md:p-8 mb-4">
      <div className="flex items-center gap-2 mb-4">
        <span className="h-2 w-2 rounded-full bg-(--fuwari-primary)" />
        <h3 className="text-sm font-bold fuwari-text-90 transition-colors">
          {m.moments_composer_title()}
        </h3>
      </div>

      <Suspense fallback={null}>
        <MomentEditor
          onSubmit={handleSubmit}
          onSaved={() => setVideoUrl("")}
          draftKey={videoUrl}
          isSubmitting={isSubmitting}
          allowEmpty={Boolean(videoUrl.trim())}
        />
      </Suspense>
      <MomentVideoField
        value={videoUrl}
        onChange={(value) => {
          setVideoUrl(value);
          setVideoError(false);
        }}
        error={videoError}
      />
    </div>
  );
}
