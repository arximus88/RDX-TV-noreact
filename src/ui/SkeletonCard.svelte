<script lang="ts">
  // Заглушка картки, поки полиця вантажиться. Не фокусується.
</script>

<span class="skeleton" aria-hidden="true">
  <span class="frame"></span>
  <span class="line"></span>
  <span class="line short"></span>
</span>

<style>
  .skeleton {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: var(--s-2);
    width: var(--card-w);
  }
  .frame,
  .line {
    display: block;
    border-radius: var(--r-m);
    background: var(--surface-1);
  }
  .frame {
    height: var(--card-h);
  }
  .line {
    height: 20px;
    border-radius: var(--r-s);
  }
  .short {
    width: 60%;
  }
</style>
