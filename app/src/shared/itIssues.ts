export const IT_ISSUE_CATEGORIES={COMPUTER:'Computer',NETWORK:'Network',PRINTER:'Printer',ACCOUNT:'Account & access',SOFTWARE:'Software',OTHER:'Other'} as const
export const IT_ISSUE_PRIORITIES={LOW:'Low',NORMAL:'Normal',HIGH:'High',URGENT:'Urgent'} as const
export const IT_ISSUE_STATUSES={OPEN:'Open',IN_PROGRESS:'In progress',RESOLVED:'Resolved',CLOSED:'Closed'} as const
export type ItIssueCategory=keyof typeof IT_ISSUE_CATEGORIES
export type ItIssuePriority=keyof typeof IT_ISSUE_PRIORITIES
export type ItIssueStatus=keyof typeof IT_ISSUE_STATUSES
export interface ItIssueInput {requestId:string;subject:string;details:string;category:ItIssueCategory;priority:ItIssuePriority}
export interface ItIssue {id:number;number:string;subject:string;details:string;category:ItIssueCategory;priority:ItIssuePriority;status:ItIssueStatus;reporterId:number;reporterName:string;reporterCode:string|null;createdAt:string;updatedAt:string;rowVersion:number}
export interface ItIssueEvent {id:number;kind:'CREATED'|'COMMENT'|'UPDATED';body:string;fromStatus:ItIssueStatus|null;toStatus:ItIssueStatus|null;fromPriority:ItIssuePriority|null;toPriority:ItIssuePriority|null;createdAt:string;actorId:number;actorName:string}
export interface ItIssueBoard {canManage:boolean;issues:ItIssue[];total:number;page:number;pageSize:number}
export interface ItIssueDetail {canManage:boolean;issue:ItIssue;events:ItIssueEvent[];hasMoreEvents:boolean}
export interface ItIssueUpdate {rowVersion:number;status:ItIssueStatus;priority:ItIssuePriority;note:string}
