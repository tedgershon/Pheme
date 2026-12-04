-- Creators can read their pending proposals even after losing the admin role.
-- Only current reviewers should see the corresponding admin notification.
ALTER POLICY "Users can view own notifications" ON public.notifications
    USING (
        user_id = (SELECT auth.uid())
        AND (
            type <> 'market_submitted'
            OR (
                EXISTS (
                    SELECT 1 FROM public.profiles
                    WHERE id = (SELECT auth.uid()) AND role IN ('admin', 'super_admin')
                )
                AND EXISTS (
                    SELECT 1 FROM public.markets m
                    WHERE m.id = notifications.market_id AND m.status = 'pending_review'
                )
            )
        )
    );
