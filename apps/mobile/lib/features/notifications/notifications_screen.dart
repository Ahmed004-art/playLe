import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/errors/app_exception.dart';
import '../../core/notifications/notification_models.dart';
import '../../core/notifications/notification_repository.dart';
import '../../core/notifications/notifications_controller.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/widgets/player_avatar.dart';

/// Stable keys for tests.
abstract final class NotificationsKeys {
  static const Key markAllRead = ValueKey('notifications-mark-all-read');
  static const Key loadMore = ValueKey('notifications-load-more');
  static Key item(String id) => ValueKey('notification-$id');
}

/// The notification inbox (Phase 14.3 - ADR-033): newest first, paged.
/// Tapping one marks it read and opens what it is about.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({
    super.key,
    required this.repository,
    required this.controller,
  });

  final NotificationRepository repository;
  final NotificationsController controller;

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  final List<AppNotification> _items = [];
  String? _nextCursor;
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool more = false}) async {
    setState(() {
      if (more) {
        _loadingMore = true;
      } else {
        _loading = true;
      }
      _error = null;
    });
    try {
      final page = await widget.repository.list(
        cursor: more ? _nextCursor : null,
      );
      if (!mounted) return;
      setState(() {
        if (!more) _items.clear();
        _items.addAll(page.items);
        _nextCursor = page.nextCursor;
      });
      if (!more) await widget.controller.refreshCount();
    } catch (e) {
      if (!mounted) return;
      setState(
        () => _error = e is AppException
            ? e.message
            : 'Could not load your notifications.',
      );
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  Future<void> _open(AppNotification n) async {
    if (!n.read) {
      try {
        await widget.controller.markRead(n);
        if (!mounted) return;
        setState(() {
          final i = _items.indexWhere((x) => x.id == n.id);
          if (i >= 0) _items[i] = n.markedRead();
        });
      } catch (_) {
        // Opening still works; the badge catches up on the next refresh.
      }
    }
    final route = n.route;
    if (route != null && mounted) context.push(route);
  }

  Future<void> _markAllRead() async {
    try {
      await widget.controller.markAllRead();
      if (!mounted) return;
      setState(() {
        for (var i = 0; i < _items.length; i++) {
          _items[i] = _items[i].markedRead();
        }
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            e is AppException ? e.message : 'Could not mark them read.',
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasUnread = _items.any((n) => !n.read);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notifications'),
        actions: [
          if (hasUnread)
            TextButton(
              key: NotificationsKeys.markAllRead,
              onPressed: _markAllRead,
              child: const Text('Mark all read'),
            ),
        ],
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_error != null && _items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_error!, textAlign: TextAlign.center),
              const SizedBox(height: AppSpacing.md),
              OutlinedButton(onPressed: _load, child: const Text('Retry')),
            ],
          ),
        ),
      );
    }
    if (_items.isEmpty) {
      return const Center(child: Text('No notifications yet.'));
    }
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        itemCount: _items.length + (_nextCursor != null ? 1 : 0),
        separatorBuilder: (_, _) => const Divider(height: 1),
        itemBuilder: (context, index) {
          if (index == _items.length) {
            return Padding(
              padding: const EdgeInsets.all(AppSpacing.md),
              child: Center(
                child: _loadingMore
                    ? const CircularProgressIndicator()
                    : OutlinedButton(
                        key: NotificationsKeys.loadMore,
                        onPressed: () => _load(more: true),
                        child: const Text('Load more'),
                      ),
              ),
            );
          }
          final n = _items[index];
          return ListTile(
            key: NotificationsKeys.item(n.id),
            leading: n.actor != null
                ? PlayerAvatar(
                    name: n.actor!.label,
                    avatarKey: n.actor!.avatarKey,
                    radius: 20,
                  )
                : const CircleAvatar(
                    radius: 20,
                    child: Icon(Icons.notifications_outlined),
                  ),
            title: Text(
              n.message,
              style: TextStyle(
                fontWeight: n.read ? FontWeight.normal : FontWeight.bold,
              ),
            ),
            subtitle: Text(_when(n.createdAt)),
            trailing: n.read
                ? null
                : Semantics(
                    label: 'Unread',
                    child: const Icon(
                      Icons.circle,
                      size: 10,
                      color: AppColors.secondary,
                    ),
                  ),
            onTap: () => _open(n),
          );
        },
      ),
    );
  }
}

String _when(DateTime at) {
  final diff = DateTime.now().difference(at);
  if (diff.inMinutes < 1) return 'Just now';
  if (diff.inHours < 1) return '${diff.inMinutes} min ago';
  if (diff.inDays < 1) return '${diff.inHours} h ago';
  if (diff.inDays < 7) return '${diff.inDays} d ago';
  final local = at.toLocal();
  return '${local.day}/${local.month}/${local.year}';
}

/// A bell with the unread count, for the account area (Phase 14.3).
class NotificationBell extends StatelessWidget {
  const NotificationBell({super.key, required this.controller});

  final NotificationsController controller;

  static const Key buttonKey = ValueKey('notification-bell');

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final count = controller.unreadCount;
        return IconButton(
          key: buttonKey,
          tooltip: count == 0
              ? 'Notifications'
              : 'Notifications, $count unread',
          onPressed: () => context.push('/notifications'),
          icon: Badge(
            isLabelVisible: count > 0,
            label: Text(count > 99 ? '99+' : '$count'),
            child: const Icon(Icons.notifications_outlined),
          ),
        );
      },
    );
  }
}
