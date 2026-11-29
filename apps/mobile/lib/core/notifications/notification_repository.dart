import '../network/api_client.dart';
import 'notification_models.dart';

/// The signed-in user's own notification inbox (Phase 14.3 - ADR-033).
abstract class NotificationRepository {
  Future<NotificationPage> list({String? cursor, int limit = 20});
  Future<int> unreadCount();
  Future<void> markRead(String id);
  Future<int> markAllRead();
}

class HttpNotificationRepository implements NotificationRepository {
  const HttpNotificationRepository({required this.apiClient});

  final ApiClient apiClient;

  @override
  Future<NotificationPage> list({String? cursor, int limit = 20}) async {
    final response = await apiClient.get<Map<String, dynamic>>(
      '/notifications',
      queryParameters: {'limit': limit, 'cursor': ?cursor},
    );
    return NotificationPage.fromJson(response.data!);
  }

  @override
  Future<int> unreadCount() async {
    final response = await apiClient.get<Map<String, dynamic>>(
      '/notifications/unread-count',
    );
    return response.data!['count'] as int;
  }

  @override
  Future<void> markRead(String id) async {
    await apiClient.post<void>('/notifications/$id/read');
  }

  @override
  Future<int> markAllRead() async {
    final response = await apiClient.post<Map<String, dynamic>>(
      '/notifications/read-all',
    );
    return response.data!['updated'] as int;
  }
}
