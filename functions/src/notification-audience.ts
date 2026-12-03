/**
 * Audience resolution for custom admin notifications.
 *
 * Pure, so it can be unit-tested without the Admin SDK. The Cloud Function
 * supplies:
 *  - `tokens`: every `fcm_tokens` doc as { uid, token, campusId }
 *  - `roleUidSet`: uids whose custom claims match the selected roles (empty = no role filter)
 *  - `campuses`: selected campuses (empty = no campus filter)
 *
 * Returns the FCM tokens that survive all active filters, in input order.
 */

export interface FcmTokenRecord {
    uid: string;
    token: string;
    campusId: string | null | undefined;
}

export interface AudienceResolution {
    /** uids whose custom claims match the selected roles; empty means no role filter. */
    roleUidSet: Set<string>;
    /** selected campuses; empty means no campus filter. */
    campuses: string[];
}

/**
 * Filters token records by the active role and campus filters, then returns
 * their FCM tokens. A token with no campusId never matches a campus filter.
 */
export function resolveAudienceTokens(
    tokens: FcmTokenRecord[],
    { roleUidSet, campuses }: AudienceResolution
): string[] {
    const campusSet = new Set(campuses);

    return tokens
        .filter((t) => {
            if (roleUidSet.size > 0 && !roleUidSet.has(t.uid)) {
                return false;
            }
            if (campusSet.size > 0) {
                if (t.campusId == null || !campusSet.has(t.campusId)) {
                    return false;
                }
            }
            return true;
        })
        .map((t) => t.token);
}
