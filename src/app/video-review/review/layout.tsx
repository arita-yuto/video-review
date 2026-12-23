import { ReviewFrame } from "@/components/review/frame";
import { ReadAheadDebug } from "@/components/review/read-ahead-debug";

export default function VideoReviewLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    return (
        <>
            <ReviewFrame>{children}</ReviewFrame>
            {process.env.NODE_ENV === "development" && <ReadAheadDebug />}
        </>
    );
}
