<script lang="ts">
	import { page } from '$app/state';
	import { isConnected } from '$lib/stores/connection';
	import { modules } from '$lib/stores/modules';

	let collapsed = $state(false);
</script>

<nav class="sidebar" class:collapsed>
	<button class="collapse-btn" onclick={() => collapsed = !collapsed}>
		{collapsed ? '>' : '<'}
	</button>

	<div class="nav-section">
		<span class="nav-label">DASHBOARD</span>
		<a href="/" class="nav-item" class:active={page.url.pathname === '/'}>
			<span class="nav-icon">HQ</span>
			{#if !collapsed}<span class="nav-text">HOME</span>{/if}
		</a>
	</div>

	<div class="nav-section">
		<span class="nav-label">{collapsed ? '' : 'MODULES'}</span>
		{#each modules as mod}
			{@const disabled = mod.requiresConnection && !$isConnected}
			{#if disabled}
				<span class="nav-item disabled">
					<span class="nav-icon">{mod.icon}</span>
					{#if !collapsed}<span class="nav-text">{mod.name}</span>{/if}
					{#if mod.phase > 1 && !collapsed}
						<span class="phase-badge">P{mod.phase}</span>
					{/if}
				</span>
			{:else}
				<a href={mod.route} class="nav-item" class:active={page.url.pathname === mod.route}>
					<span class="nav-icon">{mod.icon}</span>
					{#if !collapsed}<span class="nav-text">{mod.name}</span>{/if}
				</a>
			{/if}
		{/each}
	</div>

	<div class="sidebar-footer">
		{#if !collapsed}
			<a href="https://www.archrampart.com" target="_blank" rel="noopener" class="footer-link">archrampart.com</a>
		{/if}
	</div>
</nav>

<style>
	.sidebar {
		width: var(--sidebar-width);
		background: var(--color-bg-elevated);
		border-right: 1px solid var(--color-border);
		display: flex;
		flex-direction: column;
		overflow-y: auto;
		overflow-x: hidden;
		flex-shrink: 0;
		transition: width 0.2s ease;
		position: relative;
	}
	.sidebar.collapsed {
		width: 52px;
	}
	.collapse-btn {
		position: absolute;
		top: var(--spacing-sm);
		right: var(--spacing-sm);
		padding: 2px 6px;
		font-size: var(--font-size-xs);
		border: none;
		z-index: 1;
	}
	.nav-section {
		padding: var(--spacing-md) var(--spacing-sm);
	}
	.nav-label {
		font-size: var(--font-size-xs);
		color: var(--color-text-dim);
		letter-spacing: 2px;
		padding: 0 var(--spacing-sm);
		margin-bottom: var(--spacing-sm);
		display: block;
	}
	.nav-item {
		display: flex;
		align-items: center;
		gap: var(--spacing-sm);
		padding: var(--spacing-sm);
		border-radius: var(--radius-sm);
		color: var(--color-text);
		text-decoration: none;
		font-size: var(--font-size-sm);
		transition: all 0.15s;
		cursor: pointer;
		white-space: nowrap;
	}
	.nav-item:hover:not(.disabled) {
		background: var(--color-bg-hover);
		color: var(--color-primary);
		text-decoration: none;
	}
	.nav-item.active {
		background: var(--color-primary-glow);
		color: var(--color-primary);
		border-left: 2px solid var(--color-primary);
	}
	.nav-item.disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.nav-icon {
		font-size: var(--font-size-xs);
		font-weight: 700;
		width: 24px;
		text-align: center;
		flex-shrink: 0;
		color: var(--color-text-dim);
	}
	.nav-item.active .nav-icon,
	.nav-item:hover:not(.disabled) .nav-icon {
		color: var(--color-primary);
	}
	.nav-text {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.phase-badge {
		font-size: 9px;
		color: var(--color-text-dim);
		background: var(--color-bg);
		padding: 1px 4px;
		border-radius: 2px;
		margin-left: auto;
	}
	.sidebar-footer {
		margin-top: auto;
		padding: var(--spacing-sm) var(--spacing-md);
		border-top: 1px solid var(--color-border);
		text-align: center;
	}
	.footer-link {
		font-size: 10px;
		color: var(--color-text-dim);
		text-decoration: none;
		letter-spacing: 0.5px;
		transition: color 0.15s;
	}
	.footer-link:hover {
		color: var(--color-primary);
		text-decoration: none;
	}
</style>
