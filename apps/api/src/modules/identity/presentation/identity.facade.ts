import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ConfirmSellerSecondFactor } from '../application/use-cases/confirm-seller-second-factor.use-case';
import type { ContactEmailOf } from '../application/use-cases/contact-email-of.use-case';
import type { CustomerLanguageOf } from '../application/use-cases/customer-language-of.use-case';
import type { CustomerNameOf } from '../application/use-cases/customer-name-of.use-case';
import type { OfferReviewAlertRecipients } from '../application/use-cases/offer-review-alert-recipients.use-case';
import type { CustomerPushSessions } from '../application/use-cases/customer-push-sessions.use-case';
import type { OrderAlertSessions } from '../application/use-cases/order-alert-sessions.use-case';
import type { MailTextAlert } from '../application/use-cases/mail-text-alert.use-case';
import type { DisputeCaseAdmins } from '../application/use-cases/dispute-case-admins.use-case';
import type { SettledPlatformAdmins } from '../application/use-cases/settled-platform-admins.use-case';
import type { AdminAccountSettled } from '../application/use-cases/admin-account-settled.use-case';
import type { SeoIndexingAlertRecipients } from '../application/use-cases/seo-indexing-alert-recipients.use-case';
import type { OwnAdminEmail } from '../application/use-cases/own-admin-email.use-case';
import type { OwnOwnerEmail } from '../application/use-cases/own-owner-email.use-case';
import type { CustomerAccountErased } from '../application/use-cases/customer-account-erased.use-case';
import type { CustomerAccountOf } from '../application/use-cases/customer-account-of.use-case';
import type { AdminRequestCustomerEmailChange } from '../application/use-cases/admin-request-customer-email-change.use-case';
import type { AdminCancelCustomerEmailChange } from '../application/use-cases/admin-cancel-customer-email-change.use-case';
import type { CustomerPendingEmailOf } from '../application/use-cases/customer-pending-email-of.use-case';
import type { CancelCustomerEmailChangeForDeletion } from '../application/use-cases/cancel-customer-email-change-for-deletion.use-case';
import type { SearchCustomerAccounts } from '../application/use-cases/search-customer-accounts.use-case';
import type { CustomerAccountSummaries } from '../application/use-cases/customer-account-summaries.use-case';
import type { CustomerShortNames } from '../application/use-cases/customer-short-names.use-case';
import type { ReviewerShortNames } from '../application/use-cases/reviewer-short-names.use-case';
import type { CustomerAccountIsOwn } from '../application/use-cases/customer-account-is-own.use-case';
import type { CustomerAccountReturned } from '../application/use-cases/customer-account-returned.use-case';
import type { OwnAccountReturned } from '../application/use-cases/own-account-returned.use-case';
import type { CustomerOwnSellers } from '../application/use-cases/customer-own-sellers.use-case';
import type { OwnAccountTiedToSeller } from '../application/use-cases/own-account-tied-to-seller.use-case';
import type { CustomerAccountsTiedToStaff } from '../application/use-cases/customer-accounts-tied-to-staff.use-case';
import type { CustomerDirectoryPage } from '../application/use-cases/customer-directory-page.use-case';
import type { CustomerDirectoryRecords } from '../application/use-cases/customer-directory-records.use-case';
import type { CustomerAccountExists } from '../application/use-cases/customer-account-exists.use-case';
import type { AdminEndCustomerSessions } from '../application/use-cases/admin-end-customer-sessions.use-case';
import type { AdminRenameCustomer } from '../application/use-cases/admin-rename-customer.use-case';
import type { AdminCustomerSignIns } from '../application/use-cases/admin-customer-sign-ins.use-case';
import type { AdminCustomerSessions } from '../application/use-cases/admin-customer-sessions.use-case';
import type { AdminRevealCustomerSignIn } from '../application/use-cases/admin-reveal-customer-sign-in.use-case';
import type { AdminSignOutCustomer } from '../application/use-cases/admin-sign-out-customer.use-case';
import type { AdminSendCustomerPasswordReset } from '../application/use-cases/admin-send-customer-password-reset.use-case';
import type { CustomerSignInsRequest } from '../contracts/customer-security';
import type { EndAllCustomerSessions } from '../application/use-cases/end-all-customer-sessions.use-case';
import type { EndOtherCustomerSessions } from '../application/use-cases/end-other-customer-sessions.use-case';
import type { EraseCustomerAccount } from '../application/use-cases/erase-customer-account.use-case';
import type { DescribeSocialSignIn } from '../application/use-cases/describe-social-sign-in.use-case';
import type { DescribeActor } from '../application/use-cases/describe-actor.use-case';
import type { CheckCreditSpend } from '../application/use-cases/check-credit-spend.use-case';
import type { RequireStepUp } from '../application/use-cases/require-step-up.use-case';
import type { MembershipOf } from '../application/use-cases/membership-of.use-case';
import type { ChangeActorLabels } from '../application/use-cases/change-actor-labels.use-case';
import type { TeamMemberLabels } from '../application/use-cases/team-member-labels.use-case';
import type { TeamMembershipOf } from '../application/use-cases/team-membership-of.use-case';
import type {
  ActorDescription,
  ConfirmSecondFactorFailure,
  ContactEmailTarget,
  CreditSpendCheck,
  CreditSpendCheckFailure,
  CustomerAccountOfFailure,
  CustomerAccountRef,
  CustomerAccountSummary,
  CustomerEmailChangeCancelFailure,
  CustomerEmailChangeFailure,
  CustomerPendingEmailChange,
  CustomerShortName,
  EndOtherCustomerSessionsFailure,
  IdentityFacade,
  CustomerPushSession,
  OrderAlertSession,
  IdentityValidationFailed,
  SellerMembershipSummary,
  TeamMemberLabel,
  ChangeActorLabel,
  TeamMembersAsked,
} from '../contracts/identity.facade';
import type { StepUpFailure } from '../contracts/step-up';

/** The use cases behind the facade, one per method. */
export interface IdentityFacadeUseCases {
  readonly describeActor: DescribeActor;
  readonly membershipOf: MembershipOf;
  readonly teamMembershipOf: TeamMembershipOf;
  readonly confirmSellerSecondFactor: ConfirmSellerSecondFactor;
  readonly contactEmailOf: ContactEmailOf;
  readonly customerLanguageOf: CustomerLanguageOf;
  readonly customerNameOf: CustomerNameOf;
  readonly offerReviewAlertRecipients: OfferReviewAlertRecipients;
  readonly seoIndexingAlertRecipients: SeoIndexingAlertRecipients;
  readonly settledPlatformAdmins: SettledPlatformAdmins;
  readonly disputeCaseAdmins: DisputeCaseAdmins;
  readonly adminAccountSettled: AdminAccountSettled;
  readonly mailTextAlert: MailTextAlert;
  readonly orderAlertSessions: OrderAlertSessions;
  readonly customerPushSessions: CustomerPushSessions;
  readonly ownOwnerEmail: OwnOwnerEmail;
  readonly ownAdminEmail: OwnAdminEmail;
  readonly requireStepUp: RequireStepUp;
  readonly checkCreditSpend: CheckCreditSpend;
  readonly customerAccountOf: CustomerAccountOf;
  readonly customerAccountErased: CustomerAccountErased;
  readonly customerAccountSummaries: CustomerAccountSummaries;
  readonly searchCustomerAccounts: SearchCustomerAccounts;
  readonly customerShortNames: CustomerShortNames;
  readonly reviewerShortNames: ReviewerShortNames;
  readonly teamMemberLabels: TeamMemberLabels;
  readonly changeActorLabels: ChangeActorLabels;
  readonly endOtherCustomerSessions: EndOtherCustomerSessions;
  readonly endAllCustomerSessions: EndAllCustomerSessions;
  readonly adminEndCustomerSessions: AdminEndCustomerSessions;
  readonly customerAccountExists: CustomerAccountExists;
  readonly customerDirectoryRecords: CustomerDirectoryRecords;
  readonly customerDirectoryPage: CustomerDirectoryPage;
  readonly customerAccountIsOwn: CustomerAccountIsOwn;
  readonly ownAccountTiedToSeller: OwnAccountTiedToSeller;
  readonly customerOwnSellers: CustomerOwnSellers;
  readonly ownAccountReturned: OwnAccountReturned;
  readonly customerAccountReturned: CustomerAccountReturned;
  readonly customerAccountsTiedToStaff: CustomerAccountsTiedToStaff;
  readonly eraseCustomerAccount: EraseCustomerAccount;
  readonly adminRequestCustomerEmailChange: AdminRequestCustomerEmailChange;
  readonly adminCancelCustomerEmailChange: AdminCancelCustomerEmailChange;
  readonly customerPendingEmailOf: CustomerPendingEmailOf;
  readonly cancelCustomerEmailChangeForDeletion: CancelCustomerEmailChangeForDeletion;
  readonly adminRenameCustomer: AdminRenameCustomer;
  readonly adminCustomerSignIns: AdminCustomerSignIns;
  readonly adminCustomerSessions: AdminCustomerSessions;
  readonly adminRevealCustomerSignIn: AdminRevealCustomerSignIn;
  readonly adminSignOutCustomer: AdminSignOutCustomer;
  readonly adminSendCustomerPasswordReset: AdminSendCustomerPasswordReset;
  readonly describeSocialSignIn: DescribeSocialSignIn;
}

/**
 * The implementation of {@link IdentityFacade} (identity design 8.1): each method passes the
 * caller's `CallContext` unchanged to one use case through `execute`, so the gate runs, and
 * returns ids and codes only: the name and the email of the HTTP summary are dropped here.
 */
export class IdentityFacadeImplementation implements IdentityFacade {
  constructor(private readonly useCases: IdentityFacadeUseCases) {}

  async describeActor(context: CallContext): Promise<Result<ActorDescription, AccessDenied>> {
    const result = await this.useCases.describeActor.execute(context, {});
    // A summary that vanished under a concurrent revocation is `access.denied`, as the gate's.
    if (!result.ok) return err(result.error);
    const summary = result.value;
    return ok({
      accountId: summary.accountId,
      population: summary.population,
      sellerId: summary.sellerId,
      roleId: summary.roleId,
      permissionKeys: summary.permissionKeys,
      sellerAccessState: summary.sellerAccessState,
      secondFactorActive: summary.secondFactorActive,
      timezone: summary.timezone,
    });
  }

  /**
   * Two use cases behind one method (as `sellerAccessOf`): the actor's own id goes to
   * `identity.membership-of` (`own-resources`, allowed when not approved); any other id to
   * `identity.team-membership-of` (`identity.team-member.view`, slice 8a-1). Each runs the gate.
   */
  membershipOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<SellerMembershipSummary, AccessDenied>> {
    const own = context.actor.kind === 'authenticated' && context.actor.accountId === accountId;
    return own
      ? this.useCases.membershipOf.execute(context, { accountId })
      : this.useCases.teamMembershipOf.execute(context, { accountId });
  }

  async confirmSecondFactor(
    context: CallContext,
    code: string,
  ): Promise<Result<void, ConfirmSecondFactorFailure>> {
    const result = await this.useCases.confirmSellerSecondFactor.execute(context, { code });
    return result.ok ? ok(undefined) : err(result.error);
  }

  contactEmailOf(
    context: CallContext,
    target: ContactEmailTarget,
  ): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.contactEmailOf.execute(context, target);
  }

  customerLanguageOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.customerLanguageOf.execute(context, { accountId });
  }

  customerNameOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.customerNameOf.execute(context, { accountId });
  }

  offerReviewAlertRecipients(
    context: CallContext,
  ): Promise<Result<readonly string[], AccessDenied | { readonly code: 'access.unavailable' }>> {
    return this.useCases.offerReviewAlertRecipients.execute(context, {});
  }

  orderAlertSessions(context: CallContext, sessions: readonly OrderAlertSession[]) {
    return this.useCases.orderAlertSessions.execute(context, { sessions });
  }

  customerPushSessions(context: CallContext, sessions: readonly CustomerPushSession[]) {
    return this.useCases.customerPushSessions.execute(context, { sessions });
  }

  seoIndexingAlertRecipients(
    context: CallContext,
  ): Promise<Result<readonly string[], AccessDenied | { readonly code: 'access.unavailable' }>> {
    return this.useCases.seoIndexingAlertRecipients.execute(context, {});
  }

  mailTextAlert(context: CallContext, changedBy: Id<'Account'>) {
    return this.useCases.mailTextAlert.execute(context, { changedBy });
  }

  ownOwnerEmail(context: CallContext): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.ownOwnerEmail.execute(context, {});
  }

  ownAdminEmail(context: CallContext): Promise<Result<string | null, AccessDenied>> {
    return this.useCases.ownAdminEmail.execute(context, {});
  }

  async requireStepUp(
    context: CallContext,
    actionKey: string,
  ): Promise<Result<void, StepUpFailure>> {
    const result = await this.useCases.requireStepUp.execute(context, { actionKey });
    return result.ok ? ok(undefined) : err(result.error);
  }

  creditSpendCheck(
    context: CallContext,
    input: { readonly aboveLimit: boolean },
  ): Promise<Result<CreditSpendCheck, CreditSpendCheckFailure>> {
    return this.useCases.checkCreditSpend.execute(context, input);
  }

  customerAccountOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerAccountRef | null, CustomerAccountOfFailure>> {
    return this.useCases.customerAccountOf.execute(context, { accountId });
  }

  customerAccountErased(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<boolean, CustomerAccountOfFailure>> {
    return this.useCases.customerAccountErased.execute(context, { accountId });
  }

  requestCustomerEmailChangeForAdmin(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly email: string;
      readonly origin: string;
    },
  ): Promise<
    Result<
      { readonly changed: boolean; readonly requestedAt: Temporal.Instant | null },
      CustomerEmailChangeFailure
    >
  > {
    return this.useCases.adminRequestCustomerEmailChange.execute(context, request);
  }

  cancelCustomerEmailChangeForAdmin(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<
    Result<{ readonly code: 'email-change.cancelled' }, CustomerEmailChangeCancelFailure>
  > {
    return this.useCases.adminCancelCustomerEmailChange.execute(context, { accountId });
  }

  customerPendingEmailOf(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<CustomerPendingEmailChange | null, CustomerAccountOfFailure>> {
    return this.useCases.customerPendingEmailOf.execute(context, { accountId });
  }

  cancelCustomerEmailChangeForDeletion(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly cancelled: boolean }, CustomerAccountOfFailure>> {
    return this.useCases.cancelCustomerEmailChangeForDeletion.execute(context, { accountId });
  }

  customerAccountSummaries(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerAccountSummary[], AccessDenied | IdentityValidationFailed>> {
    return this.useCases.customerAccountSummaries.execute(context, { accountIds });
  }

  searchCustomerAccounts(
    context: CallContext,
    term: string,
  ): Promise<
    Result<
      { readonly accountIds: readonly Id<'Account'>[]; readonly capped: boolean },
      AccessDenied | IdentityValidationFailed
    >
  > {
    return this.useCases.searchCustomerAccounts.execute(context, { term });
  }

  customerShortNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerShortName[], AccessDenied | IdentityValidationFailed>> {
    return this.useCases.customerShortNames.execute(context, { accountIds });
  }

  reviewerShortNames(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly CustomerShortName[], AccessDenied | IdentityValidationFailed>> {
    return this.useCases.reviewerShortNames.execute(context, { accountIds });
  }

  async teamMemberLabels(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly TeamMemberLabel[], AccessDenied | IdentityValidationFailed>> {
    const result = await this.useCases.teamMemberLabels.execute(context, { accountIds });
    if (!result.ok) return err(result.error);
    // The role id stays inside identity; the label is enough to show the row.
    return ok(
      result.value.map((row) => ({
        accountId: row.accountId,
        displayName: row.displayName,
        role:
          row.role === null
            ? null
            : { kind: row.role.kind, seedCode: row.role.seedCode, name: row.role.name },
      })),
    );
  }

  changeActors(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<Result<readonly ChangeActorLabel[], AccessDenied | IdentityValidationFailed>> {
    return this.useCases.changeActorLabels.execute(context, { accountIds });
  }

  disputeCaseAdmins(context: CallContext) {
    return this.useCases.disputeCaseAdmins.execute(context, {});
  }

  settledPlatformAdmins(context: CallContext) {
    return this.useCases.settledPlatformAdmins.execute(context, {});
  }

  adminAccountSettled(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.adminAccountSettled.execute(context, { accountId });
  }

  async endOtherCustomerSessions(
    context: CallContext,
  ): Promise<Result<{ readonly revokedSessions: number }, EndOtherCustomerSessionsFailure>> {
    const result = await this.useCases.endOtherCustomerSessions.execute(context, {});
    return result.ok ? ok({ revokedSessions: result.value.revokedSessions }) : err(result.error);
  }

  async endAllCustomerSessions(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): Promise<Result<{ readonly revokedSessions: number }, AccessDenied>> {
    const result = await this.useCases.endAllCustomerSessions.execute(context, {
      accountId,
      requestId,
    });
    return result.ok ? ok({ revokedSessions: result.value.revokedSessions }) : err(result.error);
  }

  async endCustomerSessionsForAdmin(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): Promise<Result<{ readonly revokedSessions: number }, AccessDenied>> {
    const result = await this.useCases.adminEndCustomerSessions.execute(context, {
      accountId,
      requestId,
    });
    return result.ok ? ok({ revokedSessions: result.value.revokedSessions }) : err(result.error);
  }

  customerAccountIsOwn(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.customerAccountIsOwn.execute(context, { accountId });
  }

  async ownAccountTiedToSeller(
    context: CallContext,
    sellerId: Id<'Seller'>,
    members: TeamMembersAsked = 'active',
  ): Promise<Result<boolean, AccessDenied | { readonly code: 'access.unavailable' }>> {
    const result = await this.useCases.ownAccountTiedToSeller.execute(context, {
      sellerId,
      members,
    });
    return result.ok ? ok(result.value) : err(result.error);
  }

  customerOwnSellers(
    context: CallContext,
    accountId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ) {
    return this.useCases.customerOwnSellers.execute(context, { accountId, sellerIds });
  }

  ownAccountReturned(context: CallContext) {
    return this.useCases.ownAccountReturned.execute(context, {});
  }

  customerAccountReturned(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.customerAccountReturned.execute(context, { accountId });
  }

  customerAccountsTiedToStaff(context: CallContext) {
    return this.useCases.customerAccountsTiedToStaff.execute(context, {});
  }

  customerDirectoryRecords(context: CallContext, accountIds: readonly Id<'Account'>[]) {
    return this.useCases.customerDirectoryRecords.execute(context, { accountIds });
  }

  customerDirectoryPage(
    context: CallContext,
    request: { readonly after: Id<'Account'> | null; readonly limit: number },
  ) {
    return this.useCases.customerDirectoryPage.execute(context, request);
  }

  async customerAccountExists(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly exists: boolean }, AccessDenied>> {
    const result = await this.useCases.customerAccountExists.execute(context, { accountId });
    return result.ok ? ok({ exists: result.value.exists }) : err(result.error);
  }

  async eraseCustomerAccount(
    context: CallContext,
    accountId: Id<'Account'>,
    requestId: Id<'AccountDeletionRequest'>,
  ): ReturnType<IdentityFacade['eraseCustomerAccount']> {
    const result = await this.useCases.eraseCustomerAccount.execute(context, {
      accountId,
      requestId,
    });
    return result.ok ? ok({ code: result.value.code }) : err(result.error);
  }

  renameCustomerForAdmin(
    context: CallContext,
    input: { readonly accountId: Id<'Account'>; readonly displayName: string },
  ) {
    return this.useCases.adminRenameCustomer.execute(context, input);
  }

  adminCustomerSignIns(context: CallContext, request: CustomerSignInsRequest) {
    return this.useCases.adminCustomerSignIns.execute(context, request);
  }

  adminRevealCustomerSignIn(
    context: CallContext,
    input: { readonly accountId: Id<'Account'>; readonly signInId: Id<'SignInRecord'> },
  ) {
    return this.useCases.adminRevealCustomerSignIn.execute(context, input);
  }

  adminCustomerSessions(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.adminCustomerSessions.execute(context, { accountId });
  }

  adminSignOutCustomer(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.adminSignOutCustomer.execute(context, { accountId });
  }

  adminSendCustomerPasswordReset(context: CallContext, accountId: Id<'Account'>) {
    return this.useCases.adminSendCustomerPasswordReset.execute(context, { accountId });
  }

  async readySignInProviders(context: CallContext): Promise<readonly string[]> {
    const result = await this.useCases.describeSocialSignIn.execute(context, {});
    if (!result.ok) throw new Error('readySignInProviders: refused');
    return result.value.ready;
  }
}
