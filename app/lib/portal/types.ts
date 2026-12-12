import type { AudienceTarget } from '@/lib/insights';

export type Role = 'sales' | 'client';

export interface PortalUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  /** Clients only: the company they book for. */
  readonly clientId?: string;
  readonly title: string;
}

export interface Client {
  readonly id: string;
  readonly name: string;
  readonly industry: string;
  /** Who receives booking emails. */
  readonly contact: { readonly name: string; readonly email: string };
}

/**
 * Where a campaign is:
 * draft → (client) proposed → (sales) sent → approved → booked,
 * with changes and declined as side roads.
 */
export type CampaignStatus = 'draft' | 'proposed' | 'sent' | 'changes' | 'approved' | 'booked' | 'declined';

export type CampaignItem =
  | { readonly id: string; readonly kind: 'package'; readonly code: string }
  | { readonly id: string; readonly kind: 'screen'; readonly specId: string; readonly appMallId: string; readonly title: string }
  | SiteItem;

/**
 * One line of a client's site list, kept as their document gives it (site
 * number, mall, location, flight dates). When it matches a screen on the
 * site, specId/appMallId bring that screen's size, spec sheet and template.
 */
export interface SiteItem {
  readonly id: string;
  readonly kind: 'site';
  /** Unique within the campaign, e.g. the site number. */
  readonly ref: string;
  /** Row number in the client's document. */
  readonly no: number | null;
  readonly siteNo: string;
  readonly town: string;
  readonly mall: string;
  readonly location: string;
  /** Size as the document gives it, e.g. "1.92m X 1.08m". */
  readonly size: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly specId: string | null;
  readonly appMallId: string;
}

export interface CampaignEvent {
  readonly id: string;
  readonly at: string;
  readonly by: string;
  readonly text: string;
  /** Messages are shown in the conversation; the rest in the activity log. */
  readonly kind: 'message' | 'status' | 'edit';
}

/**
 * The two things sales (account managers and sales support) send a client:
 * a proposal (the screens we suggest for their campaign) and, once booked,
 * the site list generated from PIMS (the screens they're booked on, for the
 * client to approve, and so everyone knows how many files to make, at what
 * size, with which spec sheets and templates).
 */
/** Proposal (screens we suggest, with or without prices), site list (booked sites), or a rate card on its own (prices). */
export type DocKind = 'proposal' | 'sitelist' | 'ratecard';

export interface Campaign {
  readonly id: string;
  readonly name: string;
  /** Unset on older campaigns: a campaign with site lines is a site list. */
  readonly kind?: DocKind;
  readonly clientId: string | null;
  /** Someone who isn't a client on the site yet: who the proposal goes to. */
  readonly prospect?: Prospect | null;
  readonly objective: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly audience: AudienceTarget | null;
  readonly status: CampaignStatus;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: readonly CampaignItem[];
  readonly events: readonly CampaignEvent[];
  /** Secret in the client's booking link (/share?c=<id>&k=<key>). */
  readonly shareKey?: string;
  /** Short code for the booking link (/share?s=<code>). */
  readonly shareCode?: string;
  /** Changes the client asked for on their booking page, waiting for sales to apply or dismiss. */
  readonly clientChanges?: ClientChanges | null;
  /** Sales' prices for this proposal: in the PowerPoint, the Excel rate card and the client's proposal page (never a site list's). */
  readonly rateCard?: RateCard | null;
  /** What goes out with a proposal besides its presentation (see includesSiteList / includesRateCard). */
  readonly includes?: DocIncludes;
  /** The client's brand on screens in the mall, made in the mock-up studio: on the proposal page, the client's link and the PowerPoint. */
  readonly mockups?: readonly ProposalMockup[];
}

/** A mock-up applied to a proposal: the finished picture, stored with the API (files/<key>). */
export interface ProposalMockup {
  readonly id: string;
  /** The screen it shows, when known. */
  readonly specId: string | null;
  /** "Clearwater Mall – Pick n Pay". */
  readonly title: string;
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
}

/** A proposal can carry a site list (screens, sizes, spec sheets and templates) and a rate card (prices). */
export interface DocIncludes {
  readonly siteList?: boolean;
  readonly rateCard?: boolean;
}

/** What one line of a proposal costs: the rate card price per period, a discount, and how many periods. */
export interface RateLine {
  readonly itemId: string;
  /** Rate card price per period, in rand, excluding VAT. */
  readonly rate: number | null;
  /** Discount off the rate card, in percent. */
  readonly discount: number | null;
  /** Periods booked; null works it out from the flight dates. */
  readonly periods: number | null;
}

export type RatePeriod = 'week' | '4 weeks' | 'month' | 'flight';

export interface RateCard {
  readonly per: RatePeriod;
  readonly lines: readonly RateLine[];
  /** Show 15% VAT and the total including it. */
  readonly vat: boolean;
  /** Terms, production costs, validity: printed under the totals. */
  readonly note: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface ClientChanges {
  readonly items: readonly NewCampaignItem[];
  readonly start: string | null;
  readonly end: string | null;
  readonly note: string;
  readonly name: string;
  readonly at: string;
}

export interface Prospect {
  readonly company: string;
  readonly name: string;
  readonly email: string;
}

export interface PortalState {
  readonly version: 1;
  readonly userId: string | null;
  readonly campaigns: readonly Campaign[];
  /** Per user: the proposal "Add to proposal" puts things in. */
  readonly active: Readonly<Record<string, string>>;
  /** Per user: when they last opened their notifications. */
  readonly seen: Readonly<Record<string, string>>;
}

/** A campaign item before it has an id (Omit doesn't distribute over unions). */
export type NewCampaignItem = CampaignItem extends infer T ? (T extends CampaignItem ? Omit<T, 'id'> : never) : never;
