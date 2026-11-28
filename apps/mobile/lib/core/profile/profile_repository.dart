import '../network/api_client.dart';

/// The caller's own identity after an update (`OwnProfileResponseDto`).
class OwnProfile {
  const OwnProfile({
    required this.id,
    required this.username,
    required this.displayName,
    required this.avatarKey,
  });

  factory OwnProfile.fromJson(Map<String, dynamic> json) {
    return OwnProfile(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: json['displayName'] as String?,
      avatarKey: json['avatarKey'] as String?,
    );
  }

  final String id;
  final String username;
  final String? displayName;
  final String? avatarKey;
}

/// Editing your own profile (Phase 14.1 - ADR-031). There is deliberately
/// no way to name another user: the server takes the user from the session.
abstract class ProfileRepository {
  /// `PATCH /users/me/profile`. A blank [displayName] clears it; a `null`
  /// [avatarKey] clears the avatar. Both are always sent, so the screen's
  /// state is exactly what is saved.
  Future<OwnProfile> updateOwnProfile({
    required String displayName,
    required String? avatarKey,
  });
}

class HttpProfileRepository implements ProfileRepository {
  const HttpProfileRepository({required this.apiClient});

  final ApiClient apiClient;

  @override
  Future<OwnProfile> updateOwnProfile({
    required String displayName,
    required String? avatarKey,
  }) async {
    final response = await apiClient.patch<Map<String, dynamic>>(
      '/users/me/profile',
      data: {'displayName': displayName, 'avatarKey': avatarKey},
    );
    return OwnProfile.fromJson(response.data!);
  }
}
