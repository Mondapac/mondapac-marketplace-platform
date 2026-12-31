import { ContentFilter } from '../../platform/content-filter/content-filter';
import { Module, type FactoryProvider, type InjectionToken, type Provider } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { Clock } from '@mondapac/shared-kernel';
import {
  AUTHENTICATOR,
  AUTHORISATION_CHECK,
  JOB_CALL_CONTEXTS,
  JOB_IDENTITY_RESOLVER,
  JobCallContexts,
  type JobIdentityResolver,
  PermissionRegistry,
  registerPermissions,
  registerStepUpActions,
  STEP_UP_SOURCE,
  STEP_UP_CONSUMER_SOURCE,
  StepUpActionRegistry,
  type StepUpCheck,
  USE_CASE_GATE,
  type AuthorisationCheck,
  type UseCaseGate,
} from '../../platform/authz';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { registerAuditTargetNamer } from '../../platform/audit/audit-target-names';
import { adminAuditNamer } from './infrastructure/admin-audit-namer';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import {
  createSystemChangeRegistrar,
  SYSTEM_ACTION_PROPOSER,
  SYSTEM_REQUEST_RECORDER,
  type SystemChangeApplier,
  type SystemChangeReverter,
} from '../../platform/change-review/change-review';
import { CLOCK } from '../../platform/clock/clock.module';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { MAIL_TRANSPORT } from '../../platform/mail/mail-transport';
import { MarketRegistry } from '../../platform/market-config/market-registry';
import { LEGAL_TOPIC_GATE } from '../../platform/market-config/legal-topics';
import { SELLER_SIGN_UP_SWITCH } from '../../platform/market-config/seller-sign-up-switch';
import { RETENTION_PERIODS } from '../../platform/retention/retention-periods';
import { identityRetentionCountersProvider } from './infrastructure/identity-retention-counters';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { UNIT_OF_WORK, type UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { IDENTITY_CUSTOMER_LANGUAGE_COUNT } from './contracts/customer-language-count';
import { customerLanguageCountProvider } from './infrastructure/prisma-customer-language-count';
import { AccountAuthorisationCheck } from './application/access/account-authorisation-check';
import {
  AGENT_ACCESS_READER,
  type AgentAccessReader,
} from './application/ports/agent-access.reader';
import { AGENT_ACCESS_WRITER } from './application/ports/agent-access.writer';
import { agentAccessProviders } from './infrastructure/agent-access/agent-access-providers';
import {
  EFFECTIVE_KEY_RESOLVER,
  type EffectiveKeyResolver,
} from './application/access/effective-keys';
import {
  AdminJobIdentityResolver,
  jobIdentityResolverOf,
  SellerJobIdentityResolver,
  SessionAuthenticator,
} from './application/access/session-authenticator';
import { ACCESS_DECISION_REPOSITORY } from './application/ports/access-decision.repository';
import { REAPPLY_ALLOWANCE_REPOSITORY } from './application/ports/reapply-allowance.repository';
import { ACCESS_REVIEWERS, ADMIN_KEY_HOLDERS } from './application/ports/access-reviewers';
import {
  ACCOUNT_REPOSITORY,
  EMAIL_CHANGE_STORE,
  type AccountRepository,
} from './application/ports/account.repository';
import { COMMON_PASSWORD_LIST } from './application/ports/common-password-list';
import { IDENTITY_MAIL_COMPOSER } from './application/ports/identity-mails';
import { IDENTITY_MARKET_POLICY } from './application/ports/identity-market-policy';
import { INVITATION_REPOSITORY } from './application/ports/invitation.repository';
import { LINK_TARGETS, LINK_TOKENS } from './application/ports/link-secrets';
import { ONE_TIME_LINK_REPOSITORY } from './application/ports/one-time-link.repository';
import { PASSWORD_HASHER } from './application/ports/password-hasher';
import { ROLE_GRANT_READER, type RoleGrantReader } from './application/ports/role-grant-reader';
import { PURGED_APPLICATIONS } from './application/ports/purged-applications';
import { ROLE_SEED } from './application/ports/role-seed';
import {
  SELLER_ACCESS_REPOSITORY,
  type SellerAccessRepository,
} from './application/ports/seller-access.repository';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  ROLE_REPOSITORY,
  SELLER_MEMBERSHIP_REPOSITORY,
  type SellerMembershipRepository,
} from './application/ports/seller-team.repository';
import {
  ACTING_SESSION_REPOSITORY,
  HANDOVER_TOKENS,
  type ActingSessionRepository,
} from './application/ports/acting-session.repository';
import { SESSION_REPOSITORY, type SessionRepository } from './application/ports/session.repository';
import {
  SESSION_TOKENS,
  THROTTLE_KEYS,
  type SessionTokens,
} from './application/ports/session-secrets';
import {
  CHALLENGE_TOKENS,
  ENROLMENT_SECRET_TAGS,
  INVITATION_TOKENS,
} from './application/ports/second-factor-tokens';
import { SECOND_FACTOR_SECRETS } from './application/ports/second-factor-secrets';
import { SECOND_FACTOR_REPOSITORY } from './application/ports/second-factor.repository';
import { SIGN_IN_CHALLENGE_REPOSITORY } from './application/ports/sign-in-challenge.repository';
import { SIGN_IN_RECORD_REPOSITORY } from './application/ports/sign-in-record.repository';
import { THROTTLE_REPOSITORY } from './application/ports/throttle.repository';
import { AcceptAdminInvitation } from './application/use-cases/accept-admin-invitation.use-case';
import { AcceptSellerInvitation } from './application/use-cases/accept-seller-invitation.use-case';
import { ApproveSellerAccess } from './application/use-cases/approve-seller-access.use-case';
import { InviteSeller } from './application/use-cases/invite-seller.use-case';
import { ReapplySellerAccess } from './application/use-cases/reapply-seller-access.use-case';
import { AllowSellerReapply } from './application/use-cases/allow-seller-reapply.use-case';
import { ReinstateSellerAccess } from './application/use-cases/reinstate-seller-access.use-case';
import { RejectSellerAccess } from './application/use-cases/reject-seller-access.use-case';
import { FindAccessDecisionsByBasis } from './application/use-cases/find-access-decisions-by-basis.use-case';
import { ListSellerAccessDecisions } from './application/use-cases/list-seller-access-decisions.use-case';
import { ResendSellerInvitation } from './application/use-cases/resend-seller-invitation.use-case';
import { RevokeSellerInvitation } from './application/use-cases/revoke-seller-invitation.use-case';
import { SendReapplyAllowedMail } from './application/use-cases/send-reapply-allowed-mail.use-case';
import { SendSellerAccessMail } from './application/use-cases/send-seller-access-mail.use-case';
import { SuspendSellerAccess } from './application/use-cases/suspend-seller-access.use-case';
import { AssignAdminRole } from './application/use-cases/assign-admin-role.use-case';
import { FindCustomerAccount } from './application/use-cases/find-customer-account.use-case';
import { ListAdminTeam } from './application/use-cases/list-admin-team.use-case';
import { ListPlatformRoles } from './application/use-cases/list-platform-roles.use-case';
import type { RoleEditorDependencies } from './application/roles/role-editor';
import { TEAM_ACCESS_REPOSITORY } from './application/ports/team-access.repository';
import { ConfirmTeamAccessUpdate } from './application/use-cases/confirm-team-access-update.use-case';
import { ViewTeamAccessUpdate } from './application/use-cases/view-team-access-update.use-case';
import { SellerTeamAccessController } from './presentation/seller-team-access.controller';
import { ListSellerRoles } from './application/use-cases/list-seller-roles.use-case';
import { AssignTeamMemberRole } from './application/use-cases/assign-team-member-role.use-case';
import { InviteStaff } from './application/use-cases/invite-staff.use-case';
import { ListSellerTeam } from './application/use-cases/list-seller-team.use-case';
import { SignOutTeamMember } from './application/use-cases/sign-out-team-member.use-case';
import { RemoveTeamMember } from './application/use-cases/remove-team-member.use-case';
import { ResendStaffInvitation } from './application/use-cases/resend-staff-invitation.use-case';
import { RevokeStaffInvitation } from './application/use-cases/revoke-staff-invitation.use-case';
import { SELLER_TEAM_READER } from './application/ports/seller-team-reader';
import { CreatePlatformRole } from './application/use-cases/create-platform-role.use-case';
import { DeletePlatformRole } from './application/use-cases/delete-platform-role.use-case';
import { EditPlatformRole } from './application/use-cases/edit-platform-role.use-case';
import {
  ADMIN_INVITATION_SUBJECT_KIND,
  ADMIN_ROLES_SUBJECT_KIND,
  ADMIN_STATUS_SUBJECT_KIND,
  PEOPLE_REVIEW_AREA,
  PLATFORM_ROLE_CREATION_SUBJECT_KIND,
  PLATFORM_ROLE_DELETION_SUBJECT_KIND,
  SENSITIVE_ADMIN_INVITATION_SUBJECT_KIND,
  PLATFORM_ROLE_SUBJECT_KIND,
} from './application/people/people-review';
import {
  AdminInvitationReverter,
  PlatformRoleCreationReverter,
  PlatformRoleDeletionApplier,
  type PeopleCreationDependencies,
} from './application/people/people-creations';
import {
  INVITE_ADMIN_KEYS,
  SensitiveAdminInvitationApplier,
} from './application/people/people-invitations';
import {
  AdminRolesReverter,
  AdminStatusReverter,
  PlatformRoleReverter,
  type PeopleLabelReads,
  type PeopleReverterDependencies,
} from './application/people/people-reverters';
import { CreateSellerRole } from './application/use-cases/create-seller-role.use-case';
import { DeleteSellerRole } from './application/use-cases/delete-seller-role.use-case';
import { EditSellerRole } from './application/use-cases/edit-seller-role.use-case';
import { ADMIN_ACCOUNT_READER } from './application/ports/admin-account-reader';
import { adminAccountReaderProvider } from './infrastructure/admin-team/prisma-admin-account-reader';
import { ListSellerAccounts } from './application/use-cases/list-seller-accounts.use-case';
import { SellerAccountSummaries } from './application/use-cases/seller-account-summaries.use-case';
import { SellerAccessStates } from './application/use-cases/seller-access-states.use-case';
import { SellerIdsByState } from './application/use-cases/seller-ids-by-state.use-case';
import { SELLER_OWNER_SECURITY_READER } from './application/ports/seller-owner-security.reader';
import { SELLER_ACCOUNT_READER } from './application/ports/seller-account-reader';
import { sellerOwnerSecurityReaderProvider } from './infrastructure/sellers/prisma-seller-owner-security.reader';
import { sellerAccountReaderProvider } from './infrastructure/sellers/prisma-seller-account-reader';
import { DisableAdminAccount } from './application/use-cases/disable-admin-account.use-case';
import { DisableCustomerAccount } from './application/use-cases/disable-customer-account.use-case';
import { EnableAdminAccount } from './application/use-cases/enable-admin-account.use-case';
import { EnableCustomerAccount } from './application/use-cases/enable-customer-account.use-case';
import { InviteAdmin } from './application/use-cases/invite-admin.use-case';
import { AgentInvitationLifetime } from './application/use-cases/agent-invitation-lifetime.use-case';
import { IssueAgentInvitation } from './application/use-cases/issue-agent-invitation.use-case';
import { RevokeAgentInvitation } from './application/use-cases/revoke-agent-invitation.use-case';
import { IDENTITY_AGENT_INVITATIONS } from './contracts/agent-invitations.facade';
import { AgentInvitationsFacadeImplementation } from './presentation/agent-invitations.facade';
import { AcceptAgentInvitation } from './application/use-cases/accept-agent-invitation.use-case';
import { AgentJoinAccount } from './application/use-cases/agent-join-account.use-case';
import { FindAgentJoinInvitation } from './application/use-cases/find-agent-join-invitation.use-case';
import { StartAgentInvitationAcceptance } from './application/use-cases/start-agent-invitation-acceptance.use-case';
import { IDENTITY_SELLER_PURGE_MARK } from './contracts/seller-purge-mark.binding';
import { IDENTITY_SIGN_IN_SWITCHES } from './contracts/sign-in-switches.binding';
import { IDENTITY_AGENT_JOIN } from './contracts/agent-join.facade';
import { AgentJoinFacadeImplementation } from './presentation/agent-join.facade';
import { ResendAdminInvitation } from './application/use-cases/resend-admin-invitation.use-case';
import { EnterSellerPanel } from './application/use-cases/enter-seller-panel.use-case';
import { OpenSellerPanel } from './application/use-cases/open-seller-panel.use-case';
import { ResetOtherAdminSecondFactor } from './application/use-cases/reset-other-admin-second-factor.use-case';
import { RevokeAdminInvitation } from './application/use-cases/revoke-admin-invitation.use-case';
import { ChangeDisplayName } from './application/use-cases/change-display-name.use-case';
import { ChangePanelPreferences } from './application/use-cases/change-panel-preferences.use-case';
import { ChangeCustomerLanguage } from './application/use-cases/change-customer-language.use-case';
import { ChangeStorefrontAppearance } from './application/use-cases/change-storefront-appearance.use-case';
import { ListOwnSessions } from './application/use-cases/list-own-sessions.use-case';
import { SignOutOtherSessions } from './application/use-cases/sign-out-other-sessions.use-case';
import { ChangePassword } from './application/use-cases/change-password.use-case';
import { CompleteAdminSignIn } from './application/use-cases/complete-admin-sign-in.use-case';
import { CompleteSellerSignIn } from './application/use-cases/complete-seller-sign-in.use-case';
import { ConfirmSecondFactorEnrolment } from './application/use-cases/confirm-second-factor-enrolment.use-case';
import { ConfirmSellerSecondFactorEnrolment } from './application/use-cases/confirm-seller-second-factor-enrolment.use-case';
import { IssueFirstAdminInvitation } from './application/use-cases/issue-first-admin-invitation.use-case';
import { IssueSecondAdminInvitation } from './application/use-cases/issue-second-admin-invitation.use-case';
import { ResetAdminSecondFactor } from './application/use-cases/reset-admin-second-factor.use-case';
import { CompleteSecondFactorReplacement } from './application/use-cases/complete-second-factor-replacement.use-case';
import { RegenerateRecoveryCodes } from './application/use-cases/regenerate-recovery-codes.use-case';
import { RegenerateSellerRecoveryCodes } from './application/use-cases/regenerate-seller-recovery-codes.use-case';
import { ConfirmSellerSecondFactor } from './application/use-cases/confirm-seller-second-factor.use-case';
import { RemoveSellerSecondFactor } from './application/use-cases/remove-seller-second-factor.use-case';
import { ConfirmSellerSecondFactorReset } from './application/use-cases/confirm-seller-second-factor-reset.use-case';
import { AdminSellerOwnerRead } from './application/use-cases/admin-seller-owner-read.use-case';
import { StartSellerOwnerSecondFactorReset } from './application/use-cases/start-seller-owner-second-factor-reset.use-case';
import { StartSellerSecondFactorEnrolment } from './application/use-cases/start-seller-second-factor-enrolment.use-case';
import { StartSecondFactorReplacement } from './application/use-cases/start-second-factor-replacement.use-case';
import { SendInvitationMail } from './application/use-cases/send-invitation-mail.use-case';
import { SendSecondFactorMail } from './application/use-cases/send-second-factor-mail.use-case';
import { SignInAdmin } from './application/use-cases/sign-in-admin.use-case';
import { SignInAgent } from './application/use-cases/sign-in-agent.use-case';
import { CompleteAgentSignIn } from './application/use-cases/complete-agent-sign-in.use-case';
import { DescribeAgent } from './application/use-cases/describe-agent.use-case';
import { SignOutAgent } from './application/use-cases/sign-out-agent.use-case';
import { StartAdminInvitationAcceptance } from './application/use-cases/start-admin-invitation-acceptance.use-case';
import { StartSecondFactorEnrolment } from './application/use-cases/start-second-factor-enrolment.use-case';
import { ConfirmCustomerEmail } from './application/use-cases/confirm-customer-email.use-case';
import { ConfirmSellerEmail } from './application/use-cases/confirm-seller-email.use-case';
import { DescribeActor } from './application/use-cases/describe-actor.use-case';
import { DescribeSellerStatus } from './application/use-cases/describe-seller-status.use-case';
import { ListRegisteredSellers } from './application/use-cases/list-registered-sellers.use-case';
import { ContactEmailOf } from './application/use-cases/contact-email-of.use-case';
import { CustomerLanguageOf } from './application/use-cases/customer-language-of.use-case';
import { CustomerNameOf } from './application/use-cases/customer-name-of.use-case';
import { OfferReviewAlertRecipients } from './application/use-cases/offer-review-alert-recipients.use-case';
import { CustomerPushSessions } from './application/use-cases/customer-push-sessions.use-case';
import { OrderAlertSessions } from './application/use-cases/order-alert-sessions.use-case';
import { DisputeCaseAdmins } from './application/use-cases/dispute-case-admins.use-case';
import { AdminAccountSettled } from './application/use-cases/admin-account-settled.use-case';
import { SettledPlatformAdmins } from './application/use-cases/settled-platform-admins.use-case';
import { SeoIndexingAlertRecipients } from './application/use-cases/seo-indexing-alert-recipients.use-case';
import { MailTextAlert } from './application/use-cases/mail-text-alert.use-case';
import { OwnAdminEmail } from './application/use-cases/own-admin-email.use-case';
import { OwnOwnerEmail } from './application/use-cases/own-owner-email.use-case';
import { CustomerAccountErased } from './application/use-cases/customer-account-erased.use-case';
import { CustomerAccountOf } from './application/use-cases/customer-account-of.use-case';
import { AdminRequestCustomerEmailChange } from './application/use-cases/admin-request-customer-email-change.use-case';
import { AdminCancelCustomerEmailChange } from './application/use-cases/admin-cancel-customer-email-change.use-case';
import { ConfirmCustomerEmailChange } from './application/use-cases/confirm-customer-email-change.use-case';
import { CustomerPendingEmailOf } from './application/use-cases/customer-pending-email-of.use-case';
import { CancelCustomerEmailChangeForDeletion } from './application/use-cases/cancel-customer-email-change-for-deletion.use-case';
import { SendEmailChangeRequestedMail } from './application/use-cases/send-email-change-requested-mail.use-case';
import { SendEmailChangedMail } from './application/use-cases/send-email-changed-mail.use-case';
import { SearchCustomerAccounts } from './application/use-cases/search-customer-accounts.use-case';
import { CustomerAccountSummaries } from './application/use-cases/customer-account-summaries.use-case';
import { CustomerShortNames } from './application/use-cases/customer-short-names.use-case';
import { ReviewerShortNames } from './application/use-cases/reviewer-short-names.use-case';
import { MembershipOf } from './application/use-cases/membership-of.use-case';
import { NotifyAccessReviewers } from './application/use-cases/notify-access-reviewers.use-case';
import { PurgeExpired } from './application/use-cases/purge-expired.use-case';
import { CustomerAccountIsOwn } from './application/use-cases/customer-account-is-own.use-case';
import { CustomerAccountReturned } from './application/use-cases/customer-account-returned.use-case';
import { OwnAccountReturned } from './application/use-cases/own-account-returned.use-case';
import { CustomerOwnSellers } from './application/use-cases/customer-own-sellers.use-case';
import { OwnAccountTiedToSeller } from './application/use-cases/own-account-tied-to-seller.use-case';
import { CustomerAccountsTiedToStaff } from './application/use-cases/customer-accounts-tied-to-staff.use-case';
import { CustomerDirectoryPage } from './application/use-cases/customer-directory-page.use-case';
import { CustomerDirectoryRecords } from './application/use-cases/customer-directory-records.use-case';
import { CustomerAccountExists } from './application/use-cases/customer-account-exists.use-case';
import { AdminEndCustomerSessions } from './application/use-cases/admin-end-customer-sessions.use-case';
import { AdminRenameCustomer } from './application/use-cases/admin-rename-customer.use-case';
import { AdminCustomerSignIns } from './application/use-cases/admin-customer-sign-ins.use-case';
import { AdminCustomerSessions } from './application/use-cases/admin-customer-sessions.use-case';
import { AdminRevealCustomerSignIn } from './application/use-cases/admin-reveal-customer-sign-in.use-case';
import { AdminSignOutCustomer } from './application/use-cases/admin-sign-out-customer.use-case';
import { AdminSendCustomerPasswordReset } from './application/use-cases/admin-send-customer-password-reset.use-case';
import { EndAllCustomerSessions } from './application/use-cases/end-all-customer-sessions.use-case';
import { EndOtherCustomerSessions } from './application/use-cases/end-other-customer-sessions.use-case';
import { EraseCustomerAccount } from './application/use-cases/erase-customer-account.use-case';
import { SellerLastActivity } from './application/use-cases/seller-last-activity.use-case';
import { SellerMemberAccounts } from './application/use-cases/seller-member-accounts.use-case';
import { EraseSellerAccess } from './application/use-cases/erase-seller-access.use-case';
import { PurgeUnverifiedAccounts } from './application/use-cases/purge-unverified-accounts.use-case';
import { RegisterCustomer } from './application/use-cases/register-customer.use-case';
import { ViewPasswordRules } from './application/use-cases/view-password-rules.use-case';
import { ViewSellerSignUp } from './application/use-cases/view-seller-sign-up.use-case';
import { RegisterSeller } from './application/use-cases/register-seller.use-case';
import { RequestCustomerVerification } from './application/use-cases/request-customer-verification.use-case';
import { RequestPasswordReset } from './application/use-cases/request-password-reset.use-case';
import { RequestSellerVerification } from './application/use-cases/request-seller-verification.use-case';
import { ResetPassword } from './application/use-cases/reset-password.use-case';
import { SeedRoles } from './application/use-cases/seed-roles.use-case';
import { SellerAccessOf } from './application/use-cases/seller-access-of.use-case';
import { SellerOwnersSecondFactor } from './application/use-cases/seller-owners-second-factor.use-case';
import { SellerAccessOfSystem } from './application/use-cases/seller-access-of-system.use-case';
import { SellerApprovedSpans } from './application/use-cases/seller-approved-spans.use-case';
import { SellerApprovedSpansSystem } from './application/use-cases/seller-approved-spans-system.use-case';
import { SendExistingAccountMail } from './application/use-cases/send-existing-account-mail.use-case';
import { SendLinkMail } from './application/use-cases/send-link-mail.use-case';
import { SendOtherSessionsSignedOutMail } from './application/use-cases/send-other-sessions-signed-out-mail.use-case';
import { SendPasswordChangedMail } from './application/use-cases/send-password-changed-mail.use-case';
import { SendWelcomeMail } from './application/use-cases/send-welcome-mail.use-case';
import { SignInCustomer } from './application/use-cases/sign-in-customer.use-case';
import { ConfirmOneTapSignUp } from './application/use-cases/confirm-one-tap-sign-up.use-case';
import { DismissOneTap } from './application/use-cases/dismiss-one-tap.use-case';
import { SignInWithOneTap } from './application/use-cases/sign-in-with-one-tap.use-case';
import { StartOneTap } from './application/use-cases/start-one-tap.use-case';
import { DescribeSocialSignIn } from './application/use-cases/describe-social-sign-in.use-case';
import { LinkSignInProvider } from './application/use-cases/link-sign-in-provider.use-case';
import { SignInWithProvider } from './application/use-cases/sign-in-with-provider.use-case';
import { StartSocialSignIn } from './application/use-cases/start-social-sign-in.use-case';
import { EXTERNAL_IDENTITY_REPOSITORY } from './application/ports/external-identity.repository';
import { ONE_TAP_TOKEN_REPOSITORY } from './application/ports/one-tap-token.repository';
import { SIGN_UP_SOURCE_REPOSITORY } from './application/ports/sign-up-source.repository';
import { CountedSignUpsOfDay } from './application/use-cases/counted-sign-ups-of-day.use-case';
import { ForgetSignUpDay } from './application/use-cases/forget-sign-up-day.use-case';
import { SignUpDaysToCount } from './application/use-cases/sign-up-days-to-count.use-case';
import { IDENTITY_SIGN_UP_SOURCES } from './contracts/sign-up-sources.facade';
import { signUpSourceProviders } from './infrastructure/sign-up-sources/sign-up-source-providers';
import { SignUpSourcesFacadeImplementation } from './presentation/sign-up-sources.facade';
import {
  SIGN_IN_PROVIDER_FLOW_SECRETS,
  SIGN_IN_PROVIDERS_PORT,
} from './application/ports/sign-in-providers';
import { SIGN_IN_METHOD_SWITCHES_PORT } from './application/ports/sign-in-method-switches';
import { socialSignInProviders } from './infrastructure/social/social-sign-in-providers';
import { emailMarkProviders } from './infrastructure/email-marks/email-mark-providers';
import { emailCodeProviders } from './infrastructure/email-code/email-code-providers';
import { sellerSignUpProviders } from './infrastructure/seller-sign-up/seller-sign-up-providers';
import { SELLER_SIGN_UP_JOURNEY_REPOSITORY } from './application/ports/seller-sign-up-journey.repository';
import { SellerSignUpsStartedSince } from './application/use-cases/seller-sign-ups-started-since.use-case';
import {
  IDENTITY_SELLER_SIGN_UP_JOURNEYS,
  type SellerSignUpJourneysFacade,
} from './contracts/seller-sign-up-journeys.facade';
import { SELLER_SIGN_UP_REQUEST_REPOSITORY } from './application/ports/seller-sign-up-request.repository';
import { SELLER_SIGN_UP_SECRETS } from './application/ports/seller-sign-up-secrets';
import { CompleteSellerSignUp } from './application/use-cases/complete-seller-sign-up.use-case';
import { OpenSellerSignUp } from './application/use-cases/open-seller-sign-up.use-case';
import { RequestSellerSignUp } from './application/use-cases/request-seller-sign-up.use-case';
import { ResendSellerSignUpCode } from './application/use-cases/resend-seller-sign-up-code.use-case';
import { SendSellerSignUpCodeMail } from './application/use-cases/send-seller-sign-up-code-mail.use-case';
import { VerifySellerSignUpCode } from './application/use-cases/verify-seller-sign-up-code.use-case';
import { SellerSignUpCodeController } from './presentation/seller-sign-up-code.controller';
import { EMAIL_CODES } from './application/ports/email-code-secrets';
import { EMAIL_MARKS } from './application/ports/email-marks';
import { EMAIL_SIGN_IN_CODE_REPOSITORY } from './application/ports/email-sign-in-code.repository';
import { StartEmailSignIn } from './application/use-cases/start-email-sign-in.use-case';
import { VerifyEmailSignInCode } from './application/use-cases/verify-email-sign-in-code.use-case';
import { CompleteEmailSignUp } from './application/use-cases/complete-email-sign-up.use-case';
import { SendEmailSignInCodeMail } from './application/use-cases/send-email-sign-in-code-mail.use-case';
import { CustomerEmailCodeController } from './presentation/customer-email-code.controller';
import { creditConfirmationProviders } from './infrastructure/credit-confirmation/credit-confirmation-providers';
import { CREDIT_CONFIRMATION_CODES } from './application/ports/credit-confirmation-secrets';
import { CREDIT_CONFIRMATION_REPOSITORY } from './application/ports/credit-confirmation.repository';
import { CheckCreditSpend } from './application/use-cases/check-credit-spend.use-case';
import { SendCreditConfirmationMail } from './application/use-cases/send-credit-confirmation-mail.use-case';
import { StartCreditConfirmation } from './application/use-cases/start-credit-confirmation.use-case';
import { VerifyCreditConfirmation } from './application/use-cases/verify-credit-confirmation.use-case';
import { CustomerCreditConfirmationController } from './presentation/customer-credit-confirmation.controller';
import { CustomerGoogleOneTapController } from './presentation/customer-google-one-tap.controller';
import { CustomerSocialSignInController } from './presentation/customer-social-sign-in.controller';
import { SignInSeller } from './application/use-cases/sign-in-seller.use-case';
import { SignOut } from './application/use-cases/sign-out.use-case';
import { ChangeActorLabels } from './application/use-cases/change-actor-labels.use-case';
import { TeamMemberLabels } from './application/use-cases/team-member-labels.use-case';
import { TeamMembershipOf } from './application/use-cases/team-membership-of.use-case';
import { IDENTITY_FACADE, type IdentityFacade } from './contracts/identity.facade';
import { BUYER_LANGUAGES, type BuyerLanguages } from './application/ports/buyer-languages';
import {
  PANEL_LANGUAGE_CHOICES,
  type PanelLanguageChoices,
} from './application/ports/panel-language-choices';
import { MARKET_LANGUAGES, type MarketLanguages } from '../../platform/languages/market-languages';
import { PANEL_LANGUAGES, type PanelLanguages } from '../../platform/languages/panel-languages';
import { IDENTITY_PERMISSIONS, PLATFORM_ROLE_DELETE } from './contracts/permissions';
import { SELLER_ACCESS_CONTRACT } from './contracts/seller-access.contract';
import {
  SELLER_OWNER_SECOND_FACTOR,
  type SellerOwnerSecondFactorReader,
} from './contracts/seller-owner-second-factor.contract';
import { IDENTITY_AUDIT_ACTIONS } from './domain/audit';
import { IDENTITY_EVENTS } from './domain/events';
import {
  accountRepositoryProvider,
  emailChangeStoreProvider,
} from './infrastructure/account-repository.provider';
import { linkProviders } from './infrastructure/links/link-providers';
import { MarketConfigIdentityPolicy } from './infrastructure/market-config-identity-policy';
import { Argon2idPasswordHasher } from './infrastructure/passwords/argon2id-password-hasher';
import { CheckedInCommonPasswords } from './infrastructure/passwords/checked-in-common-passwords';
import { prismaCustomerNameScanSourceProvider } from './infrastructure/prisma-blocked-content-scan';
import { reviewerProviders } from './infrastructure/reviewers/reviewer-providers';
import { roleProviders } from './infrastructure/roles/role-providers';
import { secondFactorProviders } from './infrastructure/second-factor/second-factor-providers';
import { SECURITY_EVENTS } from '../../platform/security-events/security-events';
import { STEP_UP_REPOSITORY } from './application/ports/step-up.repository';
import type { StepUpRepository } from './application/ports/step-up.repository';
import type { SecondFactorRepository } from './application/ports/second-factor.repository';
import { AdminStepUpConsumer } from './application/step-up/admin-step-up-consumer';
import { IDENTITY_STEP_UP_ACTIONS } from './contracts/step-up';
import { ListSellerStepUpPolicy } from './application/use-cases/list-seller-step-up-policy.use-case';
import { RequireStepUp } from './application/use-cases/require-step-up.use-case';
import { SetSellerStepUpPolicy } from './application/use-cases/set-seller-step-up-policy.use-case';
import { VerifySellerStepUp } from './application/use-cases/verify-seller-step-up.use-case';
import { VerifyAdminStepUp } from './application/use-cases/verify-admin-step-up.use-case';
import { AdminStepUpController } from './presentation/admin-step-up.controller';
import { SellerStepUpController } from './presentation/seller-step-up.controller';
import { sellerProviders } from './infrastructure/sellers/seller-providers';
import { sessionProviders } from './infrastructure/sessions/session-providers';
import { AdminPasswordController } from './presentation/admin-password.controller';
import { AdminProfileController, SellerProfileController } from './presentation/profile.controller';
import { AdminSecondFactorController } from './presentation/admin-second-factor.controller';
import { AdminSessionController } from './presentation/admin-session.controller';
import { AgentSessionController } from './presentation/agent-session.controller';
import { AdminSellersController } from './presentation/admin-sellers.controller';
import { AdminSellerPanelController } from './presentation/admin-seller-panel.controller';
import { SellerSupportSessionController } from './presentation/seller-support-session.controller';
import { AdminTeamController } from './presentation/admin-team.controller';
import { CustomerEmailVerificationController } from './presentation/customer-email-verification.controller';
import { CustomerEmailChangeController } from './presentation/customer-email-change.controller';
import { CustomerPasswordController } from './presentation/customer-password.controller';
import { CustomerProfileController } from './presentation/customer-profile.controller';
import { CustomerSessionController } from './presentation/customer-session.controller';
import { CustomerSignUpController } from './presentation/customer-sign-up.controller';
import { CustomerPasswordRulesController } from './presentation/customer-password-rules.controller';
import { IdentityFacadeImplementation } from './presentation/identity.facade';
import { SellerAccessContractImplementation } from './presentation/seller-access.contract';
import { purgeExpiredJob } from './presentation/jobs/purge-expired.job';
import { purgeUnverifiedAccountsJob } from './presentation/jobs/purge-unverified-accounts.job';
import { seedRolesJob } from './presentation/jobs/seed-roles.job';
import { SellerPasswordController } from './presentation/seller-password.controller';
import { SellerRolesController } from './presentation/seller-roles.controller';
import { SellerTeamController } from './presentation/seller-team.controller';
import { SellerSecondFactorController } from './presentation/seller-second-factor.controller';
import { SellerSessionController } from './presentation/seller-session.controller';
import { SellerSignUpRulesController } from './presentation/seller-sign-up-rules.controller';
import { SellerSignUpController } from './presentation/seller-sign-up.controller';
import { identityMailSubscriptions } from './presentation/subscribers/mail.subscriptions';

/**
 * The Nest token of each dependency name the use cases of identity share: a use case's
 * dependency object is built from these by {@link useCaseProvider}, so a name always means the
 * same port.
 */
const PORT = {
  unitOfWork: UNIT_OF_WORK,
  contentFilter: ContentFilter,
  accounts: ACCOUNT_REPOSITORY,
  adminAccounts: ADMIN_ACCOUNT_READER,
  sellerAccounts: SELLER_ACCOUNT_READER,
  ownerSecurity: SELLER_OWNER_SECURITY_READER,
  sellerTeam: SELLER_TEAM_READER,
  sessions: SESSION_REPOSITORY,
  acting: ACTING_SESSION_REPOSITORY,
  handoverTokens: HANDOVER_TOKENS,
  agentAccess: AGENT_ACCESS_READER,
  agentAccessWriter: AGENT_ACCESS_WRITER,
  throttles: THROTTLE_REPOSITORY,
  records: SIGN_IN_RECORD_REPOSITORY,
  securityEvents: SECURITY_EVENTS,
  links: ONE_TIME_LINK_REPOSITORY,
  challenges: SIGN_IN_CHALLENGE_REPOSITORY,
  invitations: INVITATION_REPOSITORY,
  sellerAccess: SELLER_ACCESS_REPOSITORY,
  decisions: ACCESS_DECISION_REPOSITORY,
  reapplyAllowances: REAPPLY_ALLOWANCE_REPOSITORY,
  purgedApplications: PURGED_APPLICATIONS,
  reviewers: ACCESS_REVIEWERS,
  keyHolders: ADMIN_KEY_HOLDERS,
  memberships: SELLER_MEMBERSHIP_REPOSITORY,
  roles: ROLE_REPOSITORY,
  teamAccess: TEAM_ACCESS_REPOSITORY,
  assignments: ROLE_ASSIGNMENT_REPOSITORY,
  grants: ROLE_GRANT_READER,
  effectiveKeys: EFFECTIVE_KEY_RESOLVER,
  permissions: PermissionRegistry,
  seed: ROLE_SEED,
  hasher: PASSWORD_HASHER,
  commonPasswords: COMMON_PASSWORD_LIST,
  tokens: SESSION_TOKENS,
  keys: THROTTLE_KEYS,
  linkTokens: LINK_TOKENS,
  targets: LINK_TARGETS,
  composer: IDENTITY_MAIL_COMPOSER,
  transport: MAIL_TRANSPORT,
  outbox: OUTBOX_WRITER,
  audit: AUDIT_WRITER,
  policy: IDENTITY_MARKET_POLICY,
  signUpSwitch: SELLER_SIGN_UP_SWITCH,
  retention: RETENTION_PERIODS,
  clock: CLOCK,
  ids: ID_GENERATOR,
  factors: SECOND_FACTOR_REPOSITORY,
  secrets: SECOND_FACTOR_SECRETS,
  challengeTokens: CHALLENGE_TOKENS,
  invitationTokens: INVITATION_TOKENS,
  enrolmentTags: ENROLMENT_SECRET_TAGS,
  stepUp: STEP_UP_REPOSITORY,
  stepUpActions: StepUpActionRegistry,
  stepUpConsumer: STEP_UP_CONSUMER_SOURCE,
  signInProviders: SIGN_IN_PROVIDERS_PORT,
  signInSwitches: SIGN_IN_METHOD_SWITCHES_PORT,
  legalTopics: LEGAL_TOPIC_GATE,
  flowSecrets: SIGN_IN_PROVIDER_FLOW_SECRETS,
  externalIdentities: EXTERNAL_IDENTITY_REPOSITORY,
  oneTapTokens: ONE_TAP_TOKEN_REPOSITORY,
  signUpSources: SIGN_UP_SOURCE_REPOSITORY,
  emailChanges: EMAIL_CHANGE_STORE,
  review: SYSTEM_REQUEST_RECORDER,
  proposer: SYSTEM_ACTION_PROPOSER,
  emailSignInCodes: EMAIL_SIGN_IN_CODE_REPOSITORY,
  sellerSignUps: SELLER_SIGN_UP_REQUEST_REPOSITORY,
  sellerSignUpSecrets: SELLER_SIGN_UP_SECRETS,
  sellerSignUpJourneys: SELLER_SIGN_UP_JOURNEY_REPOSITORY,
  emailMarks: EMAIL_MARKS,
  emailCodes: EMAIL_CODES,
  creditConfirmations: CREDIT_CONFIRMATION_REPOSITORY,
  creditCodes: CREDIT_CONFIRMATION_CODES,
  languages: BUYER_LANGUAGES,
  panelLanguages: PANEL_LANGUAGE_CHOICES,
} as const satisfies Record<string, InjectionToken>;

type PortName = keyof typeof PORT;

/** The ports of the customer page's security reads and "sign out everywhere" (customers phase 2b). */
const CUSTOMER_SECURITY_PORTS = {
  unitOfWork: true,
  accounts: true,
  sessions: true,
  records: true,
  audit: true,
  clock: true,
} as const;

/** The ports of the Staff invitation re-send and revoke (slice 11): one dependency set. */
const STAFF_INVITATION_PORTS = {
  unitOfWork: true,
  accounts: true,
  roles: true,
  memberships: true,
  sellerAccess: true,
  grants: true,
  effectiveKeys: true,
  permissions: true,
  invitations: true,
  throttles: true,
  keys: true,
  outbox: true,
  audit: true,
  policy: true,
  clock: true,
} as const;

/** The provider of one of the six use cases of the role editor (slice 10): one dependency set. */
function roleEditorProvider<U>(
  type: new (gate: UseCaseGate, deps: RoleEditorDependencies) => U,
): FactoryProvider<U> {
  return useCaseProvider(type, {
    acting: true,
    unitOfWork: true,
    accounts: true,
    roles: true,
    assignments: true,
    grants: true,
    effectiveKeys: true,
    permissions: true,
    policy: true,
    outbox: true,
    audit: true,
    clock: true,
    ids: true,
  });
}

/** This module's own registrar for System requests (never exported from the barrel). */
const IDENTITY_SYSTEM_CHANGES = createSystemChangeRegistrar('identity');

/** The ports of the people reverters (Admin Inbox › System requests, area people). */
const PEOPLE_REVERTER_PORTS = {
  acting: true,
  grants: true,
  unitOfWork: true,
  accounts: true,
  roles: true,
  assignments: true,
  effectiveKeys: true,
  permissions: true,
  sessions: true,
  challenges: true,
  outbox: true,
  audit: true,
  clock: true,
} as const satisfies { readonly [K in keyof PeopleReverterDependencies]-?: true };

/**
 * The reverter of one people subject kind, registered with System requests in the area people:
 * the reverter itself (under its own token, with the label reads of its `describe`) and its
 * registration.
 */
function peopleReverter(
  subjectKind: string,
  type: new (deps: PeopleReverterDependencies, labels: PeopleLabelReads) => SystemChangeReverter,
): Provider[] {
  const token = Symbol(`IDENTITY_REVERTER:${subjectKind}`);
  const names = Object.keys(PEOPLE_REVERTER_PORTS) as PortName[];
  return [
    {
      provide: token,
      inject: [
        ChangeActorLabels,
        ListPlatformRoles,
        AUTHORISATION_CHECK,
        ...names.map((name) => PORT[name]),
      ],
      useFactory: (
        adminNames: ChangeActorLabels,
        platformRoles: ListPlatformRoles,
        authorisation: AuthorisationCheck,
        ...values: unknown[]
      ) =>
        new type(
          Object.fromEntries(
            names.map((name, index) => [name, values[index]]),
          ) as unknown as PeopleReverterDependencies,
          { adminNames, platformRoles, authorisation },
        ),
    },
    IDENTITY_SYSTEM_CHANGES.reverter(subjectKind, PEOPLE_REVIEW_AREA, token),
  ];
}

/** The ports of the people creation reverters and the delete applier (owner decision 18 Nov). */
const PEOPLE_CREATION_PORTS = {
  ...PEOPLE_REVERTER_PORTS,
  invitations: true,
  policy: true,
} as const satisfies { readonly [K in keyof PeopleCreationDependencies]-?: true };

/**
 * A creation reverter or the delete applier of area people, registered with System requests in
 * the area people (an applier for an action that waits for approval).
 */
function peopleCreationHook(
  subjectKind: string,
  mode: 'review' | { readonly approvalKeys: readonly string[] },
  type: new (
    deps: PeopleCreationDependencies,
    labels: PeopleLabelReads,
  ) => SystemChangeReverter | SystemChangeApplier,
): Provider[] {
  const token = Symbol(`IDENTITY_${mode === 'review' ? 'REVERTER' : 'APPLIER'}:${subjectKind}`);
  // An applier names the key its action needs: System requests checks the approving admin holds it.
  const names = Object.keys(PEOPLE_CREATION_PORTS) as PortName[];
  return [
    {
      provide: token,
      inject: [
        ChangeActorLabels,
        ListPlatformRoles,
        AUTHORISATION_CHECK,
        ...names.map((name) => PORT[name]),
      ],
      useFactory: (
        adminNames: ChangeActorLabels,
        platformRoles: ListPlatformRoles,
        authorisation: AuthorisationCheck,
        ...values: unknown[]
      ) =>
        new type(
          Object.fromEntries(
            names.map((name, index) => [name, values[index]]),
          ) as unknown as PeopleCreationDependencies,
          { adminNames, platformRoles, authorisation },
        ),
    },
    mode === 'review'
      ? IDENTITY_SYSTEM_CHANGES.reverter(subjectKind, PEOPLE_REVIEW_AREA, token)
      : IDENTITY_SYSTEM_CHANGES.applier(subjectKind, PEOPLE_REVIEW_AREA, mode.approvalKeys, token),
  ];
}

/**
 * The provider of one use case: the gate and the named ports, in a dependency object. `ports`
 * names every key of the use case's own dependency type, each a key of {@link PORT}, and no
 * other: the type checker refuses a missing, unknown or misnamed dependency.
 */
function useCaseProvider<D, U>(
  type: new (gate: UseCaseGate, deps: D) => U,
  ports: { readonly [K in keyof D]-?: K extends PortName ? true : never },
): FactoryProvider<U> {
  const names = Object.keys(ports) as PortName[];
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...names.map((name) => PORT[name])],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(names.map((name, index) => [name, values[index]])) as D),
  };
}

/**
 * The identity bounded context (ADR-0018; docs/design/domain/identity.md), filled slice by
 * slice. Slice 1b binds its outbox writer and registers its events (platform persistence
 * design 5.2, PN6). Slice 1d binds the password hasher (one per process: its queue is the
 * process's), the common-password list, the Market policy, the account repository, the
 * customer sign-up use case and its controller.
 *
 * Slice 2 binds the session, throttle and sign-in-record stores, the session tokens and the
 * throttle keys; the customer sign-in, sign-out and summary use cases and their controller; the
 * `identity.purge-expired` job; the facade; and the two ports `platform/` calls, exported for
 * it: the `Authenticator` (the actor guard) and the `AuthorisationCheck` (the gate, through
 * `AuthzModule.register(IdentityModule)`).
 *
 * Slice 3 binds the one-time links, the link tokens and targets and the mail composer; the
 * email confirmation and "send it again" use cases and their controller; identity's two mail
 * handlers, subscribed to its own events (the first subscriptions, identity design 9); and the
 * `identity.purge-unverified-accounts` job.
 *
 * Slice 5 binds the seller access, membership, role and assignment stores and the role seed;
 * seller self-registration, sign-in, email confirmation, "send it again" and status, with their
 * two controllers; `membershipOf`, `sellerAccessOf` (its two use cases) and the registered
 * seller paging behind the facade; the welcome mail handler; and the `identity.seed-roles` job.
 *
 * Slice 4 binds the password reset request, the reset with a link and the signed-in change, with
 * one controller per population, and the "password changed" mail handler.
 *
 * R-3 binds the reviewer read and the reviewer notice behind the seller-access contract
 * (identity design 8.7). No subscription sends it: only `sellers` calls it, after a submission.
 *
 * Slice 6b registers identity's audited actions and binds its own audit writer
 * (docs/design/domain/platform-audit.md 2, 5): the seed writes `identity.role.seeded`, and the
 * Seller Owner's email confirmation writes the three founding rows. No other module binds one.
 *
 * Slice 8a-1 pushes identity's permission catalogue into the registry; binds the grant read and
 * the one effective-key resolver (`EFFECTIVE_KEY_RESOLVER`, R-3 review N-1), injected by the
 * `AuthorisationCheck`, the reviewer read and the actor summary alike; checks the seed's keys at
 * boot; seeds the default roles and applies newer seed versions (`SeedRoles`); and binds
 * `membershipOf` for other accounts (`TeamMembershipOf`, `identity.team-member.view`).
 *
 * Slices 8a-2 and 8b bind the admin team: an admin's role change (`AssignAdminRole`, HF8), admin
 * invitations with an inviter (issue, resend, revoke; the acceptance re-checks the inviter),
 * disabling and enabling admin and customer accounts, and the admin-initiated second-factor
 * reset, behind one controller (`AdminTeamController`).
 *
 * Slice 8c binds the admin team list (`ListAdminTeam`, `identity.admin-account.view`) and its
 * account read, on the same controller.
 *
 * Slice 9 binds the access decisions (approve, reject, suspend, reinstate) with their store and
 * encrypted reasons, the decision mails (four subscriptions, E4 to E7), re-apply behind the
 * seller-access contract, and a seller created by an admin's invitation (issue, re-send, revoke,
 * and the owner's acceptance), behind `AdminSellersController` and the seller sign-up controller.
 *
 * Slice 9b binds the admin seller list (`ListSellerAccounts`, `identity.seller-access.view`) on
 * `AdminSellersController`, and `sellerAccountSummaries` behind the seller-access contract, over
 * one read of `identity`'s own tables (`SELLER_ACCOUNT_READER`).
 *
 * Slice 10 binds the role editor of both scopes (create, edit, delete: six use cases over one core)
 * and the seller catalogue (`ListSellerRoles`, `SellerRolesController`), and extends the 10a read.
 * Slice 10a binds the role catalogue read (`ListPlatformRoles`, `identity.platform-role.view`),
 * on `AdminTeamController`.
 */
@Module({
  controllers: [
    CustomerSignUpController,
    CustomerPasswordRulesController,
    CustomerSessionController,
    CustomerSocialSignInController,
    CustomerGoogleOneTapController,
    CustomerEmailCodeController,
    SellerSignUpCodeController,
    CustomerCreditConfirmationController,
    CustomerEmailVerificationController,
    CustomerEmailChangeController,
    SellerSignUpController,
    SellerSignUpRulesController,
    SellerSessionController,
    SellerSecondFactorController,
    CustomerPasswordController,
    CustomerProfileController,
    SellerPasswordController,
    SellerProfileController,
    SellerRolesController,
    SellerTeamAccessController,
    SellerTeamController,
    SellerStepUpController,
    AdminSessionController,
    AgentSessionController,
    AdminSecondFactorController,
    AdminStepUpController,
    AdminPasswordController,
    AdminProfileController,
    AdminTeamController,
    AdminSellerPanelController,
    SellerSupportSessionController,
    AdminSellersController,
  ],
  providers: [
    // "Scan existing content" (blocked words phase 6): this module's source.
    prismaCustomerNameScanSourceProvider,
    PersistenceModule.outboxWriterFor('identity'),
    registerEvents('identity', IDENTITY_EVENTS),
    PersistenceModule.auditWriterFor('identity'),
    PersistenceModule.securityEventsFor('identity'),
    registerAuditActions('identity', IDENTITY_AUDIT_ACTIONS),
    registerPermissions('identity', IDENTITY_PERMISSIONS),
    registerStepUpActions('identity', IDENTITY_STEP_UP_ACTIONS),
    { provide: PASSWORD_HASHER, useFactory: () => new Argon2idPasswordHasher() },
    { provide: COMMON_PASSWORD_LIST, useFactory: () => new CheckedInCommonPasswords() },
    {
      provide: IDENTITY_MARKET_POLICY,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => new MarketConfigIdentityPolicy(markets),
    },
    accountRepositoryProvider,
    emailChangeStoreProvider,
    ...sessionProviders,
    ...linkProviders,
    ...sellerProviders,
    ...agentAccessProviders,
    ...reviewerProviders,
    ...roleProviders,
    ...secondFactorProviders,
    ...socialSignInProviders,
    ...signUpSourceProviders,
    ...emailCodeProviders,
    ...sellerSignUpProviders,
    ...emailMarkProviders,
    ...creditConfirmationProviders,
    adminAccountReaderProvider,
    sellerAccountReaderProvider,
    sellerOwnerSecurityReaderProvider,
    {
      provide: AUTHENTICATOR,
      inject: [
        UNIT_OF_WORK,
        SESSION_REPOSITORY,
        SESSION_TOKENS,
        CLOCK,
        ACTING_SESSION_REPOSITORY,
        ROLE_GRANT_READER,
        EFFECTIVE_KEY_RESOLVER,
        AUDIT_WRITER,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        sessions: SessionRepository,
        tokens: SessionTokens,
        clock: Clock,
        acting: ActingSessionRepository,
        grants: RoleGrantReader,
        effectiveKeys: EffectiveKeyResolver,
        audit: AuditWriter,
      ) =>
        new SessionAuthenticator({
          unitOfWork,
          sessions,
          tokens,
          clock,
          acting,
          grants,
          effectiveKeys,
          audit,
        }),
    },
    {
      provide: JOB_IDENTITY_RESOLVER,
      inject: [
        UNIT_OF_WORK,
        ACCOUNT_REPOSITORY,
        SESSION_REPOSITORY,
        SELLER_MEMBERSHIP_REPOSITORY,
        CLOCK,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        accounts: AccountRepository,
        sessions: SessionRepository,
        memberships: SellerMembershipRepository,
        clock: Clock,
      ) =>
        jobIdentityResolverOf(
          new AdminJobIdentityResolver({ unitOfWork, accounts, sessions, clock }),
          new SellerJobIdentityResolver({ unitOfWork, accounts, sessions, memberships }),
        ),
    },
    {
      provide: JOB_CALL_CONTEXTS,
      inject: [JOB_IDENTITY_RESOLVER],
      useFactory: (resolver: JobIdentityResolver) => new JobCallContexts(resolver),
    },
    {
      provide: AUTHORISATION_CHECK,
      inject: [
        UNIT_OF_WORK,
        ACCOUNT_REPOSITORY,
        SELLER_MEMBERSHIP_REPOSITORY,
        SELLER_ACCESS_REPOSITORY,
        AGENT_ACCESS_READER,
        ROLE_GRANT_READER,
        EFFECTIVE_KEY_RESOLVER,
      ],
      useFactory: (
        unitOfWork: UnitOfWork,
        accounts: AccountRepository,
        memberships: SellerMembershipRepository,
        sellerAccess: SellerAccessRepository,
        agentAccess: AgentAccessReader,
        grants: RoleGrantReader,
        effectiveKeys: EffectiveKeyResolver,
      ) =>
        new AccountAuthorisationCheck({
          unitOfWork,
          accounts,
          memberships,
          sellerAccess,
          agentAccess,
          grants,
          effectiveKeys,
        }),
    },

    useCaseProvider(ViewPasswordRules, { policy: true }),
    useCaseProvider(ViewSellerSignUp, { policy: true, signUpSwitch: true }),
    useCaseProvider(RegisterCustomer, {
      unitOfWork: true,
      accounts: true,
      links: true,
      throttles: true,
      keys: true,
      outbox: true,
      hasher: true,
      commonPasswords: true,
      policy: true,
      clock: true,
      ids: true,
      signUpSources: true,
    }),
    useCaseProvider(SignInCustomer, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(DescribeSocialSignIn, {
      signInProviders: true,
      signInSwitches: true,
      legalTopics: true,
      targets: true,
    }),
    useCaseProvider(StartSocialSignIn, {
      signInProviders: true,
      signInSwitches: true,
      flowSecrets: true,
      targets: true,
    }),
    useCaseProvider(SignInWithProvider, {
      unitOfWork: true,
      accounts: true,
      externalIdentities: true,
      sessions: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      outbox: true,
      signInProviders: true,
      signInSwitches: true,
      flowSecrets: true,
      policy: true,
      clock: true,
      ids: true,
      signUpSources: true,
    }),
    // Google One Tap (guest sign-up phase 4).
    useCaseProvider(StartOneTap, {
      signInProviders: true,
      signInSwitches: true,
      legalTopics: true,
      flowSecrets: true,
    }),
    useCaseProvider(SignInWithOneTap, {
      unitOfWork: true,
      accounts: true,
      externalIdentities: true,
      sessions: true,
      records: true,
      securityEvents: true,
      tokens: true,
      outbox: true,
      signInProviders: true,
      signInSwitches: true,
      legalTopics: true,
      flowSecrets: true,
      oneTapTokens: true,
      policy: true,
      clock: true,
      ids: true,
      signUpSources: true,
    }),
    useCaseProvider(ConfirmOneTapSignUp, {
      unitOfWork: true,
      accounts: true,
      externalIdentities: true,
      sessions: true,
      records: true,
      securityEvents: true,
      tokens: true,
      outbox: true,
      signInProviders: true,
      signInSwitches: true,
      legalTopics: true,
      flowSecrets: true,
      oneTapTokens: true,
      policy: true,
      clock: true,
      ids: true,
      signUpSources: true,
      hasher: true,
    }),
    useCaseProvider(DismissOneTap, {
      unitOfWork: true,
      signInProviders: true,
      signInSwitches: true,
      legalTopics: true,
      flowSecrets: true,
      oneTapTokens: true,
    }),
    useCaseProvider(StartEmailSignIn, {
      unitOfWork: true,
      emailSignInCodes: true,
      emailCodes: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(VerifyEmailSignInCode, {
      unitOfWork: true,
      emailSignInCodes: true,
      emailCodes: true,
      throttles: true,
      keys: true,
      accounts: true,
      sessions: true,
      records: true,
      securityEvents: true,
      tokens: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CompleteEmailSignUp, {
      unitOfWork: true,
      emailSignInCodes: true,
      emailCodes: true,
      hasher: true,
      accounts: true,
      sessions: true,
      records: true,
      securityEvents: true,
      tokens: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
      signUpSources: true,
    }),
    useCaseProvider(SendEmailSignInCodeMail, {
      unitOfWork: true,
      emailSignInCodes: true,
      emailCodes: true,
      composer: true,
      transport: true,
      policy: true,
      clock: true,
    }),
    // Guest sign-up PR 1.2: what reporting's daily roll-up reads and deletes (rule `system`).
    useCaseProvider(SignUpDaysToCount, { unitOfWork: true, signUpSources: true, clock: true }),
    useCaseProvider(CountedSignUpsOfDay, { unitOfWork: true, signUpSources: true, clock: true }),
    useCaseProvider(ForgetSignUpDay, { unitOfWork: true, signUpSources: true, clock: true }),
    {
      provide: IDENTITY_SIGN_UP_SOURCES,
      inject: [SignUpDaysToCount, CountedSignUpsOfDay, ForgetSignUpDay],
      useFactory: (
        days: SignUpDaysToCount,
        counted: CountedSignUpsOfDay,
        forget: ForgetSignUpDay,
      ) => new SignUpSourcesFacadeImplementation(days, counted, forget),
    },
    // The buyer's confirmation before spending store credit (marketing 3.1e).
    useCaseProvider(CheckCreditSpend, {
      unitOfWork: true,
      creditConfirmations: true,
      stepUp: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(StartCreditConfirmation, {
      unitOfWork: true,
      accounts: true,
      creditConfirmations: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(VerifyCreditConfirmation, {
      unitOfWork: true,
      accounts: true,
      creditConfirmations: true,
      creditCodes: true,
      stepUp: true,
      throttles: true,
      keys: true,
      records: true,
      securityEvents: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SendCreditConfirmationMail, {
      unitOfWork: true,
      accounts: true,
      creditConfirmations: true,
      creditCodes: true,
      composer: true,
      transport: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(LinkSignInProvider, {
      unitOfWork: true,
      creditConfirmations: true,
      accounts: true,
      externalIdentities: true,
      sessions: true,
      records: true,
      securityEvents: true,
      signInProviders: true,
      signInSwitches: true,
      flowSecrets: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SignOut, {
      unitOfWork: true,
      sessions: true,
      outbox: true,
      clock: true,
      acting: true,
      audit: true,
    }),
    useCaseProvider(DescribeActor, {
      acting: true,
      unitOfWork: true,
      accounts: true,
      sessions: true,
      sellerAccess: true,
      grants: true,
      effectiveKeys: true,
      factors: true,
      records: true,
      policy: true,
    }),
    identityRetentionCountersProvider,
    useCaseProvider(PurgeExpired, {
      acting: true,
      audit: true,
      unitOfWork: true,
      sessions: true,
      challenges: true,
      invitations: true,
      throttles: true,
      records: true,
      links: true,
      policy: true,
      retention: true,
      clock: true,
      emailChanges: true,
      emailSignInCodes: true,
      sellerSignUps: true,
      sellerSignUpJourneys: true,
      emailMarks: true,
      creditConfirmations: true,
      oneTapTokens: true,
      signUpSources: true,
    }),
    // Customers admin email change (design note of 16 Nov 2026, Mohammad's and Hassan's reviews).
    useCaseProvider(AdminRequestCustomerEmailChange, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      links: true,
      throttles: true,
      keys: true,
      targets: true,
      policy: true,
      stepUp: true,
      stepUpActions: true,
      factors: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AdminCancelCustomerEmailChange, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      links: true,
      stepUp: true,
      stepUpActions: true,
      factors: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CancelCustomerEmailChangeForDeletion, {
      unitOfWork: true,
      accounts: true,
      links: true,
      clock: true,
    }),
    useCaseProvider(ConfirmCustomerEmailChange, {
      creditConfirmations: true,
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      links: true,
      outbox: true,
      linkTokens: true,
      audit: true,
      emailChanges: true,
      emailMarks: true,
    }),
    useCaseProvider(CustomerPendingEmailOf, {
      unitOfWork: true,
      accounts: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(SendEmailChangeRequestedMail, {
      unitOfWork: true,
      accounts: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(SendEmailChangedMail, {
      unitOfWork: true,
      accounts: true,
      composer: true,
      transport: true,
      policy: true,
      emailChanges: true,
    }),
    useCaseProvider(ConfirmCustomerEmail, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      links: true,
      outbox: true,
      linkTokens: true,
    }),
    useCaseProvider(RequestCustomerVerification, {
      unitOfWork: true,
      accounts: true,
      links: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SendLinkMail, {
      unitOfWork: true,
      accounts: true,
      links: true,
      linkTokens: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(SendExistingAccountMail, {
      unitOfWork: true,
      accounts: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(PurgeUnverifiedAccounts, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      assignments: true,
      sellerAccess: true,
      retention: true,
      clock: true,
    }),
    useCaseProvider(RegisterSeller, {
      signUpSwitch: true,
      teamAccess: true,
      seed: true,
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      memberships: true,
      roles: true,
      assignments: true,
      links: true,
      throttles: true,
      keys: true,
      outbox: true,
      hasher: true,
      commonPasswords: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    // Seller sign-up 4.2: what reporting's funnel reads.
    useCaseProvider(SellerSignUpsStartedSince, { unitOfWork: true, sellerSignUpJourneys: true }),
    {
      provide: IDENTITY_SELLER_SIGN_UP_JOURNEYS,
      inject: [SellerSignUpsStartedSince],
      useFactory: (started: SellerSignUpsStartedSince): SellerSignUpJourneysFacade => ({
        signUpsStartedSince: (context, request) => started.execute(context, request),
      }),
    },
    // Seller sign-up with an emailed code (ADR-0071 decision 6).
    useCaseProvider(RequestSellerSignUp, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpJourneys: true,
      sellerSignUpSecrets: true,
      signUpSwitch: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(OpenSellerSignUp, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpSecrets: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(ResendSellerSignUpCode, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpJourneys: true,
      sellerSignUpSecrets: true,
      signUpSwitch: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(VerifySellerSignUpCode, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpJourneys: true,
      sellerSignUpSecrets: true,
      throttles: true,
      keys: true,
      accounts: true,
      records: true,
      securityEvents: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CompleteSellerSignUp, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpJourneys: true,
      sellerSignUpSecrets: true,
      signUpSwitch: true,
      accounts: true,
      sellerAccess: true,
      teamAccess: true,
      seed: true,
      memberships: true,
      assignments: true,
      roles: true,
      decisions: true,
      grants: true,
      links: true,
      factors: true,
      challenges: true,
      sessions: true,
      throttles: true,
      keys: true,
      records: true,
      securityEvents: true,
      audit: true,
      outbox: true,
      tokens: true,
      hasher: true,
      commonPasswords: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SendSellerSignUpCodeMail, {
      unitOfWork: true,
      sellerSignUps: true,
      sellerSignUpSecrets: true,
      composer: true,
      transport: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(SignInSeller, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      memberships: true,
      sellerAccess: true,
      decisions: true,
      grants: true,
      factors: true,
      challenges: true,
      challengeTokens: true,
    }),
    useCaseProvider(CompleteSellerSignIn, {
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      secrets: true,
      challengeTokens: true,
      outbox: true,
      clock: true,
      ids: true,
      sessions: true,
      tokens: true,
      policy: true,
      memberships: true,
      sellerAccess: true,
      decisions: true,
      grants: true,
    }),
    useCaseProvider(StartSellerSecondFactorEnrolment, {
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      grants: true,
      factors: true,
      challenges: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      challengeTokens: true,
      secrets: true,
      hasher: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ConfirmSellerSecondFactorEnrolment, {
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      secrets: true,
      challengeTokens: true,
      outbox: true,
      clock: true,
      ids: true,
      sessions: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(ConfirmSellerSecondFactor, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(AdminSellerOwnerRead, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccounts: true,
      invitations: true,
      factors: true,
      records: true,
      reapplyAllowances: true,
      decisions: true,
      audit: true,
    }),
    useCaseProvider(StartSellerOwnerSecondFactorReset, {
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      factors: true,
      links: true,
      throttles: true,
      keys: true,
      targets: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ConfirmSellerSecondFactorReset, {
      unitOfWork: true,
      accounts: true,
      links: true,
      linkTokens: true,
      memberships: true,
      grants: true,
      factors: true,
      sessions: true,
      challenges: true,
      throttles: true,
      keys: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(RemoveSellerSecondFactor, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
      sessions: true,
      challenges: true,
    }),
    useCaseProvider(RegenerateSellerRecoveryCodes, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(ConfirmSellerEmail, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      links: true,
      outbox: true,
      linkTokens: true,
      memberships: true,
      sellerAccess: true,
      decisions: true,
      grants: true,
      audit: true,
      assignments: true,
    }),
    useCaseProvider(RequestSellerVerification, {
      unitOfWork: true,
      accounts: true,
      links: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(DescribeSellerStatus, {
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      decisions: true,
      grants: true,
      policy: true,
    }),
    useCaseProvider(ContactEmailOf, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      grants: true,
    }),
    useCaseProvider(CustomerLanguageOf, { unitOfWork: true, accounts: true }),
    useCaseProvider(CustomerNameOf, { unitOfWork: true, accounts: true }),
    useCaseProvider(OfferReviewAlertRecipients, { keyHolders: true }),
    useCaseProvider(SeoIndexingAlertRecipients, { keyHolders: true }),
    useCaseProvider(DisputeCaseAdmins, { keyHolders: true }),
    useCaseProvider(AdminAccountSettled, {
      unitOfWork: true,
      assignments: true,
      clock: true,
    }),
    useCaseProvider(SettledPlatformAdmins, {
      unitOfWork: true,
      roles: true,
      assignments: true,
      factors: true,
      clock: true,
    }),
    useCaseProvider(MailTextAlert, { keyHolders: true, unitOfWork: true, accounts: true }),
    useCaseProvider(CustomerPushSessions, { unitOfWork: true, sessions: true, accounts: true }),
    useCaseProvider(OrderAlertSessions, {
      unitOfWork: true,
      sessions: true,
      accounts: true,
      memberships: true,
      sellerAccess: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(OwnAdminEmail, { unitOfWork: true, accounts: true }),
    useCaseProvider(OwnOwnerEmail, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      grants: true,
    }),
    useCaseProvider(CustomerAccountOf, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerAccountErased, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerAccountSummaries, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(SearchCustomerAccounts, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(CustomerShortNames, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(ReviewerShortNames, { unitOfWork: true, accounts: true, contentFilter: true }),
    useCaseProvider(MembershipOf, { unitOfWork: true, memberships: true, assignments: true }),
    useCaseProvider(TeamMembershipOf, { unitOfWork: true, memberships: true, assignments: true }),
    useCaseProvider(TeamMemberLabels, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      roles: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(ChangeActorLabels, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(SellerAccessOf, { unitOfWork: true, sellerAccess: true }),
    useCaseProvider(SellerAccessOfSystem, { unitOfWork: true, sellerAccess: true }),
    useCaseProvider(SellerApprovedSpans, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
    }),
    useCaseProvider(SellerApprovedSpansSystem, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
    }),
    useCaseProvider(SellerOwnersSecondFactor, { unitOfWork: true, ownerSecurity: true }),
    useCaseProvider(ListRegisteredSellers, { unitOfWork: true, sellerAccess: true }),
    useCaseProvider(NotifyAccessReviewers, {
      unitOfWork: true,
      sellerAccess: true,
      reviewers: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(SeedRoles, {
      unitOfWork: true,
      roles: true,
      seed: true,
      permissions: true,
      clock: true,
      ids: true,
      audit: true,
    }),
    useCaseProvider(SendWelcomeMail, {
      unitOfWork: true,
      accounts: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(RequestPasswordReset, {
      unitOfWork: true,
      accounts: true,
      links: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ResetPassword, {
      creditConfirmations: true,
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      links: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      ids: true,
      keys: true,
      linkTokens: true,
      audit: true,
      outbox: true,
      hasher: true,
      commonPasswords: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(ChangePassword, {
      creditConfirmations: true,
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      secrets: true,
      sessions: true,
      links: true,
      throttles: true,
      records: true,
      securityEvents: true,
      ids: true,
      keys: true,
      tokens: true,
      audit: true,
      outbox: true,
      hasher: true,
      commonPasswords: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(ChangeDisplayName, {
      contentFilter: true,
      unitOfWork: true,
      accounts: true,
      audit: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(ChangePanelPreferences, {
      unitOfWork: true,
      accounts: true,
      panelLanguages: true,
    }),
    {
      provide: PANEL_LANGUAGE_CHOICES,
      inject: [PANEL_LANGUAGES],
      useFactory: (languages: PanelLanguages): PanelLanguageChoices => ({
        published: (context, panel) => languages.publishedOn(context, panel),
      }),
    },
    // Buyer account backend: a customer keeps the own storefront look on the account.
    useCaseProvider(ChangeStorefrontAppearance, {
      unitOfWork: true,
      accounts: true,
    }),
    // Buyer profile: a customer keeps the own language on the account.
    useCaseProvider(ChangeCustomerLanguage, {
      unitOfWork: true,
      accounts: true,
      languages: true,
    }),
    {
      provide: BUYER_LANGUAGES,
      inject: [MARKET_LANGUAGES],
      useFactory: (facade: MarketLanguages): BuyerLanguages => ({
        published: (context) => facade.publishedLanguages(context),
      }),
    },
    // Profile package 4: the holder's own signed-in devices, and signing out the others.
    useCaseProvider(ListOwnSessions, { unitOfWork: true, sessions: true, clock: true }),
    useCaseProvider(SignOutOtherSessions, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      keys: true,
      outbox: true,
      policy: true,
      audit: true,
      clock: true,
    }),
    // Customers package 5b (account deletion): end the other sessions, and erase the account.
    useCaseProvider(EndOtherCustomerSessions, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(EndAllCustomerSessions, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminEndCustomerSessions, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(AdminRenameCustomer, {
      contentFilter: true,
      unitOfWork: true,
      accounts: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    // Customers management phase 2b: the customer page's security section, behind the facade.
    useCaseProvider(AdminCustomerSignIns, CUSTOMER_SECURITY_PORTS),
    useCaseProvider(AdminCustomerSessions, CUSTOMER_SECURITY_PORTS),
    useCaseProvider(AdminRevealCustomerSignIn, CUSTOMER_SECURITY_PORTS),
    useCaseProvider(AdminSignOutCustomer, CUSTOMER_SECURITY_PORTS),
    useCaseProvider(AdminSendCustomerPasswordReset, {
      unitOfWork: true,
      accounts: true,
      links: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(CustomerDirectoryRecords, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerDirectoryPage, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerAccountExists, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerDirectoryRecords, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerDirectoryPage, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerAccountIsOwn, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(OwnAccountTiedToSeller, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerOwnSellers, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(CustomerAccountsTiedToStaff, {
      unitOfWork: true,
      accounts: true,
    }),
    useCaseProvider(OwnAccountReturned, {
      unitOfWork: true,
      accounts: true,
      emailMarks: true,
      clock: true,
    }),
    useCaseProvider(CustomerAccountReturned, {
      unitOfWork: true,
      accounts: true,
      emailMarks: true,
      clock: true,
    }),
    useCaseProvider(EraseCustomerAccount, {
      unitOfWork: true,
      accounts: true,
      audit: true,
      emailMarks: true,
      retention: true,
      clock: true,
    }),
    useCaseProvider(SellerLastActivity, { unitOfWork: true, sellerAccounts: true }),
    useCaseProvider(SellerMemberAccounts, { unitOfWork: true, memberships: true }),
    useCaseProvider(EraseSellerAccess, {
      unitOfWork: true,
      accounts: true,
      memberships: true,
      assignments: true,
      invitations: true,
      sellerAccess: true,
      decisions: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendOtherSessionsSignedOutMail, {
      unitOfWork: true,
      accounts: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(SendPasswordChangedMail, {
      unitOfWork: true,
      accounts: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    // Slice 7b: admin sign-in with its second factor, enrolment, devices, invitations.
    useCaseProvider(SignInAdmin, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      factors: true,
      challenges: true,
      links: true,
      outbox: true,
      challengeTokens: true,
    }),
    useCaseProvider(CompleteAdminSignIn, {
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      secrets: true,
      challengeTokens: true,
      outbox: true,
      clock: true,
      ids: true,
      sessions: true,
      tokens: true,
      audit: true,
      policy: true,
    }),
    // Agents A2 (ADR-0045 decisions 4 to 6): the admin sequence for the agent population.
    useCaseProvider(SignInAgent, {
      unitOfWork: true,
      accounts: true,
      sessions: true,
      throttles: true,
      records: true,
      securityEvents: true,
      hasher: true,
      tokens: true,
      keys: true,
      policy: true,
      clock: true,
      ids: true,
      factors: true,
      challenges: true,
      links: true,
      outbox: true,
      challengeTokens: true,
    }),
    useCaseProvider(CompleteAgentSignIn, {
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      secrets: true,
      challengeTokens: true,
      outbox: true,
      clock: true,
      ids: true,
      sessions: true,
      tokens: true,
      audit: true,
      policy: true,
      agentAccess: true,
    }),
    useCaseProvider(SignOutAgent, {
      acting: true,
      audit: true,
      unitOfWork: true,
      sessions: true,
      outbox: true,
      clock: true,
    }),
    useCaseProvider(DescribeAgent, {
      acting: true,
      unitOfWork: true,
      accounts: true,
      sessions: true,
      sellerAccess: true,
      grants: true,
      effectiveKeys: true,
      factors: true,
      records: true,
      policy: true,
    }),
    useCaseProvider(StartSecondFactorEnrolment, {
      unitOfWork: true,
      accounts: true,
      links: true,
      factors: true,
      challenges: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      linkTokens: true,
      challengeTokens: true,
      secrets: true,
      hasher: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ConfirmSecondFactorEnrolment, {
      unitOfWork: true,
      accounts: true,
      challenges: true,
      factors: true,
      throttles: true,
      records: true,
      securityEvents: true,
      keys: true,
      secrets: true,
      challengeTokens: true,
      outbox: true,
      clock: true,
      ids: true,
      sessions: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(StartSecondFactorReplacement, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(CompleteSecondFactorReplacement, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
      sessions: true,
      challenges: true,
      tokens: true,
    }),
    useCaseProvider(RegenerateRecoveryCodes, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
    }),
    useCaseProvider(IssueFirstAdminInvitation, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      invitations: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(IssueSecondAdminInvitation, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      invitations: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(StartAdminInvitationAcceptance, {
      unitOfWork: true,
      invitations: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      secrets: true,
      enrolmentTags: true,
      commonPasswords: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(AcceptAdminInvitation, {
      unitOfWork: true,
      accounts: true,
      invitations: true,
      roles: true,
      assignments: true,
      factors: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      enrolmentTags: true,
      secrets: true,
      hasher: true,
      commonPasswords: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ResetAdminSecondFactor, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(FindCustomerAccount, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(ListAdminTeam, {
      unitOfWork: true,
      accounts: true,
      adminAccounts: true,
      invitations: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      factors: true,
      policy: true,
      review: true,
      clock: true,
    }),
    useCaseProvider(ListPlatformRoles, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      review: true,
    }),
    useCaseProvider(ViewTeamAccessUpdate, {
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      memberships: true,
      roles: true,
      teamAccess: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      seed: true,
    }),
    useCaseProvider(ConfirmTeamAccessUpdate, {
      unitOfWork: true,
      accounts: true,
      sellerAccess: true,
      memberships: true,
      roles: true,
      teamAccess: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      seed: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(ListSellerRoles, {
      teamAccess: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
    }),
    useCaseProvider(ListSellerTeam, {
      unitOfWork: true,
      accounts: true,
      sellerTeam: true,
      invitations: true,
      roles: true,
      memberships: true,
      sellerAccess: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(InviteStaff, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      memberships: true,
      sellerAccess: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      invitations: true,
      throttles: true,
      keys: true,
      targets: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ResendStaffInvitation, STAFF_INVITATION_PORTS),
    useCaseProvider(RevokeStaffInvitation, STAFF_INVITATION_PORTS),
    useCaseProvider(AssignTeamMemberRole, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      memberships: true,
      sellerAccess: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SignOutTeamMember, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      memberships: true,
      sellerAccess: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(RemoveTeamMember, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      memberships: true,
      sellerAccess: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(CreatePlatformRole, {
      acting: true,
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      policy: true,
      outbox: true,
      audit: true,
      review: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(EditPlatformRole, {
      acting: true,
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      policy: true,
      outbox: true,
      audit: true,
      review: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(DeletePlatformRole, {
      acting: true,
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      policy: true,
      outbox: true,
      audit: true,
      proposer: true,
      clock: true,
      ids: true,
    }),
    roleEditorProvider(CreateSellerRole),
    roleEditorProvider(EditSellerRole),
    roleEditorProvider(DeleteSellerRole),
    useCaseProvider(AssignAdminRole, {
      acting: true,
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      outbox: true,
      audit: true,
      review: true,
      clock: true,
    }),
    useCaseProvider(InviteAdmin, {
      stepUpConsumer: true,
      review: true,
      proposer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ResendAdminInvitation, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
    }),
    // Agents phase 2 B1, part 3a: the agent invitation of a join code, for the agents module.
    useCaseProvider(AgentInvitationLifetime, { policy: true }),
    useCaseProvider(IssueAgentInvitation, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(RevokeAgentInvitation, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
    }),
    {
      provide: IDENTITY_AGENT_INVITATIONS,
      inject: [AgentInvitationLifetime, IssueAgentInvitation, RevokeAgentInvitation],
      useFactory: (
        lifetime: AgentInvitationLifetime,
        issueInvitation: IssueAgentInvitation,
        revokeInvitation: RevokeAgentInvitation,
      ) =>
        new AgentInvitationsFacadeImplementation({ lifetime, issueInvitation, revokeInvitation }),
    },
    // Agents phase 2 B1, part 3b: the agent join, for the agents module's join routes.
    useCaseProvider(FindAgentJoinInvitation, {
      unitOfWork: true,
      invitations: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(StartAgentInvitationAcceptance, {
      unitOfWork: true,
      invitations: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      secrets: true,
      enrolmentTags: true,
      commonPasswords: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(AcceptAgentInvitation, {
      unitOfWork: true,
      accounts: true,
      invitations: true,
      agentAccessWriter: true,
      factors: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      enrolmentTags: true,
      secrets: true,
      hasher: true,
      commonPasswords: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(AgentJoinAccount, { unitOfWork: true, accounts: true }),
    {
      provide: IDENTITY_AGENT_JOIN,
      inject: [
        FindAgentJoinInvitation,
        StartAgentInvitationAcceptance,
        AcceptAgentInvitation,
        AgentJoinAccount,
      ],
      useFactory: (
        find: FindAgentJoinInvitation,
        start: StartAgentInvitationAcceptance,
        accept: AcceptAgentInvitation,
        ownAccount: AgentJoinAccount,
      ) => new AgentJoinFacadeImplementation({ find, start, accept, ownAccount }),
    },
    useCaseProvider(RevokeAdminInvitation, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      invitations: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(DisableAdminAccount, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(EnableAdminAccount, {
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      review: true,
      clock: true,
    }),
    ...peopleReverter(PLATFORM_ROLE_SUBJECT_KIND, PlatformRoleReverter),
    ...peopleReverter(ADMIN_ROLES_SUBJECT_KIND, AdminRolesReverter),
    ...peopleReverter(ADMIN_STATUS_SUBJECT_KIND, AdminStatusReverter),
    ...peopleCreationHook(
      PLATFORM_ROLE_CREATION_SUBJECT_KIND,
      'review',
      PlatformRoleCreationReverter,
    ),
    ...peopleCreationHook(ADMIN_INVITATION_SUBJECT_KIND, 'review', AdminInvitationReverter),
    ...peopleCreationHook(
      PLATFORM_ROLE_DELETION_SUBJECT_KIND,
      { approvalKeys: [PLATFORM_ROLE_DELETE.key] },
      PlatformRoleDeletionApplier,
    ),
    // Owner decision of 18 Nov 2026, 14:06Z: with every key of InviteAdmin's rule (`allOf`).
    ...peopleCreationHook(
      SENSITIVE_ADMIN_INVITATION_SUBJECT_KIND,
      { approvalKeys: INVITE_ADMIN_KEYS },
      SensitiveAdminInvitationApplier,
    ),
    useCaseProvider(DisableCustomerAccount, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(EnableCustomerAccount, {
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(OpenSellerPanel, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccess: true,
      sellerAccounts: true,
      sessions: true,
      acting: true,
      handoverTokens: true,
      stepUpConsumer: true,
      targets: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(EnterSellerPanel, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccess: true,
      sessions: true,
      acting: true,
      tokens: true,
      handoverTokens: true,
      clock: true,
    }),
    useCaseProvider(ResetOtherAdminSecondFactor, {
      stepUpConsumer: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      assignments: true,
      grants: true,
      effectiveKeys: true,
      factors: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    useCaseProvider(SendInvitationMail, {
      unitOfWork: true,
      invitations: true,
      invitationTokens: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(SendSecondFactorMail, {
      unitOfWork: true,
      accounts: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    // Slice 9: the access decisions, re-apply, the decision mails and the seller invitations.
    useCaseProvider(ApproveSellerAccess, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(RejectSellerAccess, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SuspendSellerAccess, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ReinstateSellerAccess, {
      unitOfWork: true,
      sellerAccess: true,
      decisions: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      sessions: true,
      challenges: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    // Sellers design R-7: the way out of the re-application limit, and its mail.
    useCaseProvider(AllowSellerReapply, {
      unitOfWork: true,
      purgedApplications: true,
      sellerAccess: true,
      reapplyAllowances: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(SendReapplyAllowedMail, {
      unitOfWork: true,
      sellerAccess: true,
      memberships: true,
      grants: true,
      accounts: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(ReapplySellerAccess, {
      unitOfWork: true,
      sellerAccess: true,
      accounts: true,
      memberships: true,
      grants: true,
      effectiveKeys: true,
      policy: true,
      outbox: true,
      audit: true,
      clock: true,
    }),
    // Slice 9b: the admin seller list (HTTP) and `sellerAccountSummaries` (contract below).
    useCaseProvider(ListSellerAccounts, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccounts: true,
      policy: true,
      targets: true,
      clock: true,
    }),
    useCaseProvider(SellerAccountSummaries, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccounts: true,
      policy: true,
    }),
    // Sellers slice 6b: the admin part of R-6, ids by state and counts (contract below).
    useCaseProvider(SellerAccessStates, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccounts: true,
    }),
    useCaseProvider(SellerIdsByState, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      sellerAccounts: true,
      policy: true,
    }),
    // Slice 9a: the R-5 reads of the decisions, for `sellers` only (contract below).
    useCaseProvider(ListSellerAccessDecisions, {
      unitOfWork: true,
      decisions: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
    }),
    useCaseProvider(FindAccessDecisionsByBasis, { unitOfWork: true, decisions: true }),
    useCaseProvider(SendSellerAccessMail, {
      unitOfWork: true,
      decisions: true,
      memberships: true,
      grants: true,
      accounts: true,
      targets: true,
      composer: true,
      transport: true,
      policy: true,
    }),
    useCaseProvider(InviteSeller, {
      purgedApplications: true,
      teamAccess: true,
      seed: true,
      unitOfWork: true,
      accounts: true,
      roles: true,
      grants: true,
      effectiveKeys: true,
      sellerAccess: true,
      memberships: true,
      invitations: true,
      throttles: true,
      keys: true,
      targets: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(ResendSellerInvitation, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(RevokeSellerInvitation, {
      unitOfWork: true,
      accounts: true,
      grants: true,
      effectiveKeys: true,
      invitations: true,
      throttles: true,
      keys: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
    }),
    useCaseProvider(AcceptSellerInvitation, {
      unitOfWork: true,
      accounts: true,
      invitations: true,
      roles: true,
      assignments: true,
      memberships: true,
      sellerAccess: true,
      grants: true,
      effectiveKeys: true,
      permissions: true,
      throttles: true,
      keys: true,
      invitationTokens: true,
      hasher: true,
      commonPasswords: true,
      outbox: true,
      audit: true,
      policy: true,
      clock: true,
      ids: true,
    }),
    useCaseProvider(RequireStepUp, {
      unitOfWork: true,
      stepUp: true,
      stepUpActions: true,
      factors: true,
      clock: true,
    }),
    useCaseProvider(ListSellerStepUpPolicy, {
      unitOfWork: true,
      stepUp: true,
      stepUpActions: true,
    }),
    useCaseProvider(VerifySellerStepUp, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
      stepUp: true,
      stepUpActions: true,
    }),
    useCaseProvider(VerifyAdminStepUp, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
      stepUp: true,
      stepUpActions: true,
    }),
    useCaseProvider(SetSellerStepUpPolicy, {
      unitOfWork: true,
      accounts: true,
      factors: true,
      throttles: true,
      keys: true,
      secrets: true,
      outbox: true,
      clock: true,
      audit: true,
      policy: true,
      stepUp: true,
      stepUpActions: true,
    }),
    {
      // What `platform/authz` binds to STEP_UP_CONSUMER: the single-use spend of an admin proof
      // inside the guarded use case's own unit (issue #491).
      provide: STEP_UP_CONSUMER_SOURCE,
      inject: [STEP_UP_REPOSITORY, StepUpActionRegistry, SECOND_FACTOR_REPOSITORY, CLOCK],
      useFactory: (
        stepUp: StepUpRepository,
        stepUpActions: StepUpActionRegistry,
        factors: SecondFactorRepository,
        clock: Clock,
      ) => new AdminStepUpConsumer({ stepUp, stepUpActions, factors, clock }),
    },
    {
      // What `platform/authz` binds to the route guard `@RequiresStepUp(...)`: the same use case as
      // the facade's `requireStepUp`, through the gate.
      provide: STEP_UP_SOURCE,
      inject: [RequireStepUp],
      useFactory: (requireStepUp: RequireStepUp): StepUpCheck => ({
        async check(context, actionKey, subject) {
          const result = await requireStepUp.execute(context, {
            actionKey,
            ...(subject === undefined ? {} : { subject }),
          });
          return result.ok ? ok(undefined) : err(result.error);
        },
      }),
    },
    registerAuditTargetNamer<[IdentityFacade]>('identity', [IDENTITY_FACADE], adminAuditNamer),
    {
      provide: IDENTITY_FACADE,
      inject: [
        DescribeActor,
        MembershipOf,
        TeamMembershipOf,
        ConfirmSellerSecondFactor,
        ContactEmailOf,
        CustomerLanguageOf,
        CustomerNameOf,
        OfferReviewAlertRecipients,
        SeoIndexingAlertRecipients,
        SettledPlatformAdmins,
        DisputeCaseAdmins,
        AdminAccountSettled,
        MailTextAlert,
        OrderAlertSessions,
        CustomerPushSessions,
        OwnOwnerEmail,
        OwnAdminEmail,
        RequireStepUp,
        CheckCreditSpend,
        CustomerAccountOf,
        CustomerAccountErased,
        CustomerAccountSummaries,
        SearchCustomerAccounts,
        CustomerShortNames,
        ReviewerShortNames,
        TeamMemberLabels,
        ChangeActorLabels,
        EndOtherCustomerSessions,
        EndAllCustomerSessions,
        AdminEndCustomerSessions,
        CustomerAccountExists,
        CustomerDirectoryRecords,
        CustomerDirectoryPage,
        CustomerAccountIsOwn,
        OwnAccountTiedToSeller,
        CustomerOwnSellers,
        OwnAccountReturned,
        CustomerAccountReturned,
        CustomerAccountsTiedToStaff,
        EraseCustomerAccount,
        AdminRequestCustomerEmailChange,
        AdminCancelCustomerEmailChange,
        CustomerPendingEmailOf,
        CancelCustomerEmailChangeForDeletion,
        AdminRenameCustomer,
        AdminCustomerSignIns,
        AdminCustomerSessions,
        AdminRevealCustomerSignIn,
        AdminSignOutCustomer,
        AdminSendCustomerPasswordReset,
        DescribeSocialSignIn,
      ],
      useFactory: (
        describeActor: DescribeActor,
        membershipOf: MembershipOf,
        teamMembershipOf: TeamMembershipOf,
        confirmSellerSecondFactor: ConfirmSellerSecondFactor,
        contactEmailOf: ContactEmailOf,
        customerLanguageOf: CustomerLanguageOf,
        customerNameOf: CustomerNameOf,
        offerReviewAlertRecipients: OfferReviewAlertRecipients,
        seoIndexingAlertRecipients: SeoIndexingAlertRecipients,
        settledPlatformAdmins: SettledPlatformAdmins,
        disputeCaseAdmins: DisputeCaseAdmins,
        adminAccountSettled: AdminAccountSettled,
        mailTextAlert: MailTextAlert,
        orderAlertSessions: OrderAlertSessions,
        customerPushSessions: CustomerPushSessions,
        ownOwnerEmail: OwnOwnerEmail,
        ownAdminEmail: OwnAdminEmail,
        requireStepUp: RequireStepUp,
        checkCreditSpend: CheckCreditSpend,
        customerAccountOf: CustomerAccountOf,
        customerAccountErased: CustomerAccountErased,
        customerAccountSummaries: CustomerAccountSummaries,
        searchCustomerAccounts: SearchCustomerAccounts,
        customerShortNames: CustomerShortNames,
        reviewerShortNames: ReviewerShortNames,
        teamMemberLabels: TeamMemberLabels,
        changeActorLabels: ChangeActorLabels,
        endOtherCustomerSessions: EndOtherCustomerSessions,
        endAllCustomerSessions: EndAllCustomerSessions,
        adminEndCustomerSessions: AdminEndCustomerSessions,
        customerAccountExists: CustomerAccountExists,
        customerDirectoryRecords: CustomerDirectoryRecords,
        customerDirectoryPage: CustomerDirectoryPage,
        customerAccountIsOwn: CustomerAccountIsOwn,
        ownAccountTiedToSeller: OwnAccountTiedToSeller,
        customerOwnSellers: CustomerOwnSellers,
        ownAccountReturned: OwnAccountReturned,
        customerAccountReturned: CustomerAccountReturned,
        customerAccountsTiedToStaff: CustomerAccountsTiedToStaff,
        eraseCustomerAccount: EraseCustomerAccount,
        adminRequestCustomerEmailChange: AdminRequestCustomerEmailChange,
        adminCancelCustomerEmailChange: AdminCancelCustomerEmailChange,
        customerPendingEmailOf: CustomerPendingEmailOf,
        cancelCustomerEmailChangeForDeletion: CancelCustomerEmailChangeForDeletion,
        adminRenameCustomer: AdminRenameCustomer,
        adminCustomerSignIns: AdminCustomerSignIns,
        adminCustomerSessions: AdminCustomerSessions,
        adminRevealCustomerSignIn: AdminRevealCustomerSignIn,
        adminSignOutCustomer: AdminSignOutCustomer,
        adminSendCustomerPasswordReset: AdminSendCustomerPasswordReset,
        describeSocialSignIn: DescribeSocialSignIn,
      ) =>
        new IdentityFacadeImplementation({
          describeActor,
          membershipOf,
          teamMembershipOf,
          confirmSellerSecondFactor,
          contactEmailOf,
          customerLanguageOf,
          customerNameOf,
          offerReviewAlertRecipients,
          seoIndexingAlertRecipients,
          settledPlatformAdmins,
          disputeCaseAdmins,
          adminAccountSettled,
          mailTextAlert,
          orderAlertSessions,
          customerPushSessions,
          ownOwnerEmail,
          ownAdminEmail,
          requireStepUp,
          checkCreditSpend,
          customerAccountOf,
          customerAccountErased,
          customerAccountSummaries,
          searchCustomerAccounts,
          customerShortNames,
          reviewerShortNames,
          teamMemberLabels,
          changeActorLabels,
          endOtherCustomerSessions,
          endAllCustomerSessions,
          adminEndCustomerSessions,
          customerAccountExists,
          customerDirectoryRecords,
          customerDirectoryPage,
          customerAccountIsOwn,
          ownAccountTiedToSeller,
          customerOwnSellers,
          ownAccountReturned,
          customerAccountReturned,
          customerAccountsTiedToStaff,
          eraseCustomerAccount,
          adminRequestCustomerEmailChange,
          adminCancelCustomerEmailChange,
          customerPendingEmailOf,
          cancelCustomerEmailChangeForDeletion,
          adminRenameCustomer,
          adminCustomerSignIns,
          adminCustomerSessions,
          adminRevealCustomerSignIn,
          adminSignOutCustomer,
          adminSendCustomerPasswordReset,
          describeSocialSignIn,
        }),
    },
    // Only the payout adapter of commission-payouts may import this one (dependency-cruiser).
    {
      provide: SELLER_OWNER_SECOND_FACTOR,
      inject: [SellerOwnersSecondFactor],
      useFactory: (owners: SellerOwnersSecondFactor): SellerOwnerSecondFactorReader => ({
        ownersSecured: (context, sellerIds) => owners.execute(context, { sellerIds }),
      }),
    },
    {
      // The calls only `sellers` may consume (ADR-0022 decision 6): a token of their own,
      // imported through a contract file that is not in index.ts and that a boundary rule
      // limits to modules/sellers/.
      provide: SELLER_ACCESS_CONTRACT,
      inject: [
        SellerAccessOf,
        SellerAccessOfSystem,
        SellerApprovedSpans,
        SellerApprovedSpansSystem,
        SellerAccountSummaries,
        SellerIdsByState,
        SellerAccessStates,
        ListRegisteredSellers,
        NotifyAccessReviewers,
        ApproveSellerAccess,
        RejectSellerAccess,
        ReapplySellerAccess,
        DescribeSellerStatus,
        ListSellerAccessDecisions,
        FindAccessDecisionsByBasis,
        EraseSellerAccess,
        SellerLastActivity,
        SellerMemberAccounts,
      ],
      useFactory: (
        sellerAccessOf: SellerAccessOf,
        sellerAccessOfSystem: SellerAccessOfSystem,
        sellerApprovedSpans: SellerApprovedSpans,
        sellerApprovedSpansSystem: SellerApprovedSpansSystem,
        sellerAccountSummaries: SellerAccountSummaries,
        sellerIdsByState: SellerIdsByState,
        sellerAccessStates: SellerAccessStates,
        listRegisteredSellers: ListRegisteredSellers,
        notifyAccessReviewers: NotifyAccessReviewers,
        approveSellerAccess: ApproveSellerAccess,
        rejectSellerAccess: RejectSellerAccess,
        reapplySellerAccess: ReapplySellerAccess,
        describeSellerStatus: DescribeSellerStatus,
        listSellerAccessDecisions: ListSellerAccessDecisions,
        findAccessDecisionsByBasis: FindAccessDecisionsByBasis,
        eraseSellerAccess: EraseSellerAccess,
        sellerLastActivity: SellerLastActivity,
        sellerMemberAccounts: SellerMemberAccounts,
      ) =>
        new SellerAccessContractImplementation({
          sellerAccessOf,
          sellerAccessOfSystem,
          sellerApprovedSpans,
          sellerApprovedSpansSystem,
          sellerAccountSummaries,
          sellerIdsByState,
          sellerAccessStates,
          listRegisteredSellers,
          notifyAccessReviewers,
          approveSellerAccess,
          rejectSellerAccess,
          reapplySellerAccess,
          describeSellerStatus,
          listSellerAccessDecisions,
          findAccessDecisionsByBasis,
          eraseSellerAccess,
          sellerLastActivity,
          sellerMemberAccounts,
        }),
    },
    registerJobsFrom(
      'identity',
      [PurgeExpired, PurgeUnverifiedAccounts, SeedRoles],
      (purge: PurgeExpired, purgeUnverified: PurgeUnverifiedAccounts, seedRoles: SeedRoles) => [
        purgeExpiredJob(purge),
        purgeUnverifiedAccountsJob(purgeUnverified),
        seedRolesJob(seedRoles),
      ],
    ),
    registerSubscriptionsFrom(
      'identity',
      [
        SendLinkMail,
        SendExistingAccountMail,
        SendWelcomeMail,
        SendPasswordChangedMail,
        SendInvitationMail,
        SendSecondFactorMail,
        SendSellerAccessMail,
        SendOtherSessionsSignedOutMail,
        SendEmailChangeRequestedMail,
        SendEmailChangedMail,
        SendEmailSignInCodeMail,
        SendCreditConfirmationMail,
        SendSellerSignUpCodeMail,
        SendReapplyAllowedMail,
      ],
      (
        sendLinkMail: SendLinkMail,
        sendExistingAccountMail: SendExistingAccountMail,
        sendWelcomeMail: SendWelcomeMail,
        sendPasswordChangedMail: SendPasswordChangedMail,
        sendInvitationMail: SendInvitationMail,
        sendSecondFactorMail: SendSecondFactorMail,
        sendSellerAccessMail: SendSellerAccessMail,
        sendOtherSessionsSignedOutMail: SendOtherSessionsSignedOutMail,
        sendEmailChangeRequestedMail: SendEmailChangeRequestedMail,
        sendEmailChangedMail: SendEmailChangedMail,
        sendEmailSignInCodeMail: SendEmailSignInCodeMail,
        sendCreditConfirmationMail: SendCreditConfirmationMail,
        sendSellerSignUpCodeMail: SendSellerSignUpCodeMail,
        sendReapplyAllowedMail: SendReapplyAllowedMail,
      ) =>
        identityMailSubscriptions(
          sendLinkMail,
          sendExistingAccountMail,
          sendWelcomeMail,
          sendPasswordChangedMail,
          sendInvitationMail,
          sendSecondFactorMail,
          sendSellerAccessMail,
          sendOtherSessionsSignedOutMail,
          sendEmailChangeRequestedMail,
          sendEmailChangedMail,
          sendEmailSignInCodeMail,
          sendCreditConfirmationMail,
          sendSellerSignUpCodeMail,
          sendReapplyAllowedMail,
        ),
    ),
    // Counts for the languages Turn off impact line (language module build phase 10).
    customerLanguageCountProvider,
  ],
  exports: [
    IDENTITY_AGENT_INVITATIONS,
    IDENTITY_AGENT_JOIN,
    IDENTITY_CUSTOMER_LANGUAGE_COUNT,
    IDENTITY_SIGN_UP_SOURCES,
    IDENTITY_SELLER_SIGN_UP_JOURNEYS,
    AUTHENTICATOR,
    AUTHORISATION_CHECK,
    JOB_CALL_CONTEXTS,
    IDENTITY_FACADE,
    SELLER_ACCESS_CONTRACT,
    SELLER_OWNER_SECOND_FACTOR,
    STEP_UP_SOURCE,
    STEP_UP_CONSUMER_SOURCE,
    // Bound by settings' SignInSwitchesBindingModule (settings keeps the switches).
    IDENTITY_SIGN_IN_SWITCHES,
    // Bound by sellers' SellerPurgeMarkBindingModule (sellers keeps the mark).
    IDENTITY_SELLER_PURGE_MARK,
  ],
})
export class IdentityModule {}
