# Oakbloom - what ArcAngel needs from Fedora and from Intel's own package source (2.170). Run as root, after the user typed
# their password in the system's own window (pkexec). The same source and packages as in ArcAngel's install.sh.
set -e
if [ ! -f /etc/yum.repos.d/oneAPI.repo ]; then
  cat > /etc/yum.repos.d/oneAPI.repo <<'REPO'
[oneAPI]
name=Intel oneAPI repository
baseurl=https://yum.repos.intel.com/oneapi
enabled=1
gpgcheck=1
repo_gpgcheck=1
gpgkey=https://yum.repos.intel.com/intel-gpg-keys/GPG-PUB-KEY-INTEL-SW-PRODUCTS.PUB
REPO
fi
exec dnf install -y intel-oneapi-compiler-dpcpp-cpp intel-oneapi-mkl-sycl-devel intel-compute-runtime oneapi-level-zero intel-ocloc cmake ninja-build python3
