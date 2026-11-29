import '../errors/app_exception.dart';
import '../network/api_client.dart';
import 'betting_models.dart';

/// Phase 14.4 (ADR-034): the signed-in player's own betting history,
/// `GET /matches/betting-history`. Read-only. The server decides whose
/// history it is from the session; nothing here can ask for anyone else's.
abstract class BettingRepository {
  Future<BettingHistoryPage> getHistory({
    BettingHistoryFilter filter = const BettingHistoryFilter(),
    String? cursor,
    int limit = 20,
  });
}

class HttpBettingRepository implements BettingRepository {
  const HttpBettingRepository({required this.apiClient});

  final ApiClient apiClient;

  @override
  Future<BettingHistoryPage> getHistory({
    BettingHistoryFilter filter = const BettingHistoryFilter(),
    String? cursor,
    int limit = 20,
  }) async {
    final response = await apiClient.get<Map<String, dynamic>>(
      '/matches/betting-history',
      queryParameters: {'limit': limit, 'cursor': ?cursor, ...filter.toQuery()},
    );
    final data = response.data;
    if (data == null) {
      throw const NetworkException(
        'The server sent a response this app does not understand.',
      );
    }
    try {
      return BettingHistoryPage.fromJson(data);
    } on FormatException {
      throw const NetworkException(
        'The server sent a response this app does not understand.',
      );
    } on TypeError {
      throw const NetworkException(
        'The server sent a response this app does not understand.',
      );
    }
  }
}
