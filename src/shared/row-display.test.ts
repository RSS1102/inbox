import { describe, expect, it } from 'vitest'
import {
  getReasonBadgeTone,
  getVisibleAuthorRoleLabel,
  getVisibleReviewDecision,
  ROW_DISPLAY_OPTIONS,
} from './row-display'

describe('getVisibleAuthorRoleLabel', () => {
  it('shows only permissioned roles and first-time contributors', () => {
    expect(getVisibleAuthorRoleLabel('OWNER')).toBe('Owner')
    expect(getVisibleAuthorRoleLabel('MEMBER')).toBe('Member')
    expect(getVisibleAuthorRoleLabel('COLLABORATOR')).toBe('Collaborator')
    expect(getVisibleAuthorRoleLabel('FIRST_TIME_CONTRIBUTOR')).toBe('First-time')
    expect(getVisibleAuthorRoleLabel('FIRST_TIMER')).toBe('First-time')
  })

  it('hides CONTRIBUTOR, NONE, MANNEQUIN, and undefined associations', () => {
    expect(getVisibleAuthorRoleLabel('CONTRIBUTOR')).toBeUndefined()
    expect(getVisibleAuthorRoleLabel('NONE')).toBeUndefined()
    expect(getVisibleAuthorRoleLabel('MANNEQUIN')).toBeUndefined()
    expect(getVisibleAuthorRoleLabel(undefined)).toBeUndefined()
  })
})

describe('getVisibleReviewDecision', () => {
  it('shows only APPROVED and CHANGES_REQUESTED with matching tone and icon', () => {
    expect(getVisibleReviewDecision('APPROVED')).toEqual({
      label: 'Approved',
      tone: 'emerald',
      iconKey: 'check',
    })
    expect(getVisibleReviewDecision('CHANGES_REQUESTED')).toEqual({
      label: 'Changes requested',
      tone: 'red',
      iconKey: 'file-diff',
    })
  })

  it('hides REVIEW_REQUIRED and undefined decisions', () => {
    expect(getVisibleReviewDecision('REVIEW_REQUIRED')).toBeUndefined()
    expect(getVisibleReviewDecision(undefined)).toBeUndefined()
  })
})

describe('getReasonBadgeTone', () => {
  it('maps notification reasons to consistent semantic badge tones', () => {
    expect(getReasonBadgeTone('review_requested')).toBe('amber')
    expect(getReasonBadgeTone('approval_requested')).toBe('amber')
    expect(getReasonBadgeTone('access_requested')).toBe('amber')
    expect(getReasonBadgeTone('mention')).toBe('emerald')
    expect(getReasonBadgeTone('team_mention')).toBe('teal')
    expect(getReasonBadgeTone('assigned')).toBe('sky')
    expect(getReasonBadgeTone('author')).toBe('violet')
    expect(getReasonBadgeTone('comment')).toBe('indigo')
    expect(getReasonBadgeTone('review_submitted')).toBe('purple')
    expect(getReasonBadgeTone('security_alert')).toBe('red')
    expect(getReasonBadgeTone('merge_blocked')).toBe('rose')
    expect(getReasonBadgeTone('ci_activity')).toBe('orange')
    expect(getReasonBadgeTone('state_change')).toBe('fuchsia')
    expect(getReasonBadgeTone('invitation')).toBe('blue')
    expect(getReasonBadgeTone('starred')).toBe('yellow')
    expect(getReasonBadgeTone('manual')).toBe('neutral')
    expect(getReasonBadgeTone('followed')).toBe('neutral')
    expect(getReasonBadgeTone('unknown')).toBe('neutral')
  })
})

describe('rowDisplayOptions', () => {
  it('describes author, role, and approval options without @ prefix or Contributor', () => {
    const authorOpt = ROW_DISPLAY_OPTIONS.find(opt => opt.key === 'author')
    const roleOpt = ROW_DISPLAY_OPTIONS.find(opt => opt.key === 'authorAssociation')
    const reviewOpt = ROW_DISPLAY_OPTIONS.find(opt => opt.key === 'reviewStatus')

    expect(authorOpt?.description).not.toContain('@')
    expect(roleOpt?.description).not.toContain('Contributor')
    expect(roleOpt?.description).toContain('Collaborator')
    expect(reviewOpt?.description).toContain('Approved')
    expect(reviewOpt?.description).toContain('Changes requested')
  })
})
