-- Review requests last only while the proposal awaits a decision (#145).
--
-- notify_admins_market_submitted sends each admin a market_submitted
-- notification. Once any admin approves or denies the market, the request is
-- done, so it leaves every recipient's notification list and unread count.
-- Visibility follows the market's stored status rather than a cleanup step:
-- a request that was already reviewed, or that is written after the review
-- commits, is hidden the same way, and a failed review leaves it visible.
-- The rows stay in the table; the service role still reads them.

DROP POLICY "Users can view own notifications" ON public.notifications;

CREATE POLICY "Users can view own notifications" ON public.notifications
    FOR SELECT USING (
        auth.uid() = user_id
        AND (
            type <> 'market_submitted'
            OR EXISTS (
                SELECT 1 FROM public.markets m
                WHERE m.id = notifications.market_id
                  AND m.status = 'pending_review'
            )
        )
    );
