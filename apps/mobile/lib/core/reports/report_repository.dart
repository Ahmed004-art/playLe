import '../network/api_client.dart';

/// Phase 14.5 (ADR-035): why a player is being reported. The API value is the
/// server's `PlayerReportReason`; the labels are what the player sees.
enum ReportReason {
  cheating('CHEATING', 'Cheating', 'Hacks, bots or exploiting the game'),
  harassment(
    'HARASSMENT',
    'Harassment or abuse',
    'Threats, insults or bullying',
  ),
  offensiveName(
    'OFFENSIVE_NAME_OR_AVATAR',
    'Offensive name or avatar',
    'Their name or picture is offensive',
  ),
  unsportsmanlike(
    'UNSPORTSMANLIKE',
    'Unsportsmanlike conduct',
    'Stalling, quitting on purpose or other bad sportsmanship',
  ),
  scamOrSpam('SCAM_OR_SPAM', 'Scam or spam', 'Scams, spam or suspicious links'),
  other('OTHER', 'Something else', 'Tell us what happened below');

  const ReportReason(this.apiValue, this.label, this.hint);

  final String apiValue;
  final String label;
  final String hint;
}

/// The same limit, in the same unit, the server enforces on a description:
/// Unicode code points (`String.runes`) - what PostgreSQL's `char_length()`
/// counts - not visible characters (grapheme clusters, which Flutter's
/// `maxLength` counts) and not UTF-16 units (`String.length`). An emoji with a
/// variation selector is two; a family emoji is five (review M1).
const int maxReportDescriptionLength = 500;

/// A description's length as the server and database count it.
int reportDescriptionLength(String text) => text.runes.length;

/// Submits player reports (`POST /reports`). There is deliberately no way to
/// read reports back: only admins see them, and a reported player is never
/// told who reported them. Failures are `NetworkException`s with the HTTP
/// status (409: already reported here; 404: player or match not available;
/// 429: too many reports today).
abstract class ReportRepository {
  Future<void> submit({
    required String reportedUserId,
    required ReportReason reason,
    String? description,
    String? matchId,
  });
}

class HttpReportRepository implements ReportRepository {
  const HttpReportRepository({required this.apiClient});

  final ApiClient apiClient;

  @override
  Future<void> submit({
    required String reportedUserId,
    required ReportReason reason,
    String? description,
    String? matchId,
  }) async {
    final text = description?.trim();
    await apiClient.post<Map<String, dynamic>>(
      '/reports',
      data: {
        'reportedUserId': reportedUserId,
        'reason': reason.apiValue,
        if (text != null && text.isNotEmpty) 'description': text,
        'matchId': ?matchId,
      },
    );
  }
}
