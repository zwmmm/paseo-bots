import { useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { type PluginClientContext, type PluginScreenProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { AssistantSidebar } from "./client/sidebar";
import { connectAssistantHost } from "./client/data";
import { messages } from "./client/strings";
import { UiMetrics } from "./client/ui";
import { installReviews } from "./client/reviews";
import { ApprovalSettings } from "./client/approval-settings";
import { REVIEW_KIND, reviewRow, scheduledResult, SCHEDULE_RESULT_KIND } from "./shared/bots";
import { ScheduledResult } from "./client/schedule-result";
import { DELEGATION_STARTED_KIND, delegationStarted } from "./shared/delegation";
import { DelegationComposerItem, DelegationStarted } from "./client/delegation";
import { delegationTimeline } from "./client/delegation-timeline";

function OpenChat({ navigation, params }: PluginScreenProps) {
  // Paseo 0.17 exposes native Agent navigation to screens, but not to sidebar items.
  const { agentId, serverId } = params;
  useEffect(() => {
    if (navigation && agentId && serverId) navigation.openAgent({ agentId, serverId });
  }, [navigation, agentId, serverId]);
  return null;
}

export default function contribute(client: PluginClientContext) {
  const { cache, disconnect } = connectAssistantHost(client);
  const reviews = installReviews(client, cache);
  function Sidebar(props: PluginSidebarItemProps) {
    const compact = props.layout.compact || props.layout.platform !== "web";
    const reviewScopes = reviews.useScopes() ?? undefined;
    return <QueryClientProvider client={cache}>
      <UiMetrics compact={compact}><AssistantSidebar key={props.host.id} {...props} reviewScopes={reviewScopes} /></UiMetrics>
    </QueryClientProvider>;
  }

  const removeSidebar = client.addSidebarHeaderItem({ id: "assistants", title: messages.message("assistants"), Component: Sidebar });
  const removeSettings = client.addSettingsScreen({
    id: "approvals", title: messages.message("approvals"), icon: "ClipboardCheck", Component: ApprovalSettings,
  });
  const removeNavigation = client.addScreen({ id: "open-chat", title: messages.message("assistants"), Component: OpenChat });
  const removeResult = client.addTimelineRenderer({
    kind: SCHEDULE_RESULT_KIND, version: 1, schema: scheduledResult,
    Component: (props) => <QueryClientProvider client={cache}><ScheduledResult {...props} openScreen={client.openScreen} /></QueryClientProvider>,
  });
  const removeReview = client.addTimelineRenderer({
    kind: REVIEW_KIND, version: 1, schema: reviewRow, Component: reviews.Timeline,
  });
  const removeDelegation = client.addComposerItem?.({ id: "bot-delegation", Component: (props) =>
    <QueryClientProvider client={cache}><DelegationComposerItem {...props} /></QueryClientProvider>,
  });
  const removeDelegationStarted = client.addTimelineRenderer({
    kind: DELEGATION_STARTED_KIND, version: 1, schema: delegationStarted,
    Component: (props) => <DelegationStarted {...props} openRun={(agentId) => {
      client.openScreen({ screenId: "open-chat", params: { agentId, serverId: props.host.id } });
    }} />,
  });
  const removeDelegationTimeline = client.addTimelineTransformer?.(delegationTimeline);
  return () => { removeDelegationTimeline?.(); removeDelegationStarted(); removeDelegation?.(); reviews.dispose(); removeReview(); removeSidebar(); removeSettings(); removeNavigation(); removeResult(); disconnect(); };
}
