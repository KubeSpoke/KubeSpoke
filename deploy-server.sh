#!/usr/bin/env bash
# 涓€琛屽懡浠ゆ妸 KubeSpoke Server 閮ㄧ讲杩涘綋鍓?kubectl 涓婁笅鏂囨寚鍚戠殑闆嗙兢锛?#   bash <(curl -fsSL https://raw.githubusercontent.com/KubeSpoke/KubeSpoke/master/deploy-server.sh)
# 鍙敤鐜鍙橀噺瑕嗙洊锛歂AMESPACE / IMAGE / SERVICE_TYPE / NODE_PORT / INGRESS_HOST / INGRESS_CLASS
#                      / INGRESS_TLS / INGRESS_TLS_SECRET / CERT_MANAGER_ISSUER / CERT_MANAGER_NS_ISSUER
#                      / HOST_PATH锛堟帶鍒跺彴璐﹀彿钀藉湪鑺傜偣涓婄殑杩欎釜鐩綍锛?# 鍦ㄧ粓绔噷鐩存帴璺戜細鍏堥棶鐢?NodePort 杩樻槸 nginx Ingress锛岄€?Ingress 鍐嶉棶鍩熷悕銆佹槸鍚﹀惎鐢?TLS銆?# 璇佷功鏄?cert-manager 鑷姩绛惧彂杩樻槸宸叉湁 Secret锛?# 鐢?curl | bash 绠￠亾璺戜笉浼氬脊闂锛岃璧?Ingress 灏辫嚜宸卞甫 INGRESS_HOST=xxx
#锛堣 https 鍐嶅姞 INGRESS_TLS=true锛宑ert-manager 鑷姩绛惧彂灏卞啀鍔?CERT_MANAGER_ISSUER=<ClusterIssuer 鍚?锛夈€?set -euo pipefail

NAMESPACE="${NAMESPACE:-kubespoke}"
# 閽夊叿浣撶増鏈彿锛屼笉鐢?:latest 鈥斺€?鎵?tag 鍙戠増杩囧幓骞朵笉浼氬埛鏂?:latest锛岄拤浣忔墠涓嶄細瑁呭埌鏃х増銆?# 鍙戞柊鐗堟湰鏃惰繖閲岃涓€骞舵敼锛圧EADME 鐨?docker run 鍚岀悊锛夈€?IMAGE="${IMAGE:-crpi-gr7j2r1czfy1t1uu.cn-hangzhou.personal.cr.aliyuncs.com/springhgui/kubespoke-server:0.5.8}"
INGRESS_HOST="${INGRESS_HOST:-}"
INGRESS_CLASS="${INGRESS_CLASS:-nginx}"
# 鎺у埗鍙拌处鍙锋槸 SQLite锛?app/App_Data/kubespoke.db锛夛紝涓嶈惤鍗峰氨闅?pod 閲嶅缓娑堝け銆?# 鐢?hostPath 鑰屼笉鏄?PVC锛氬崟鍓湰鍦烘櫙涓嶉渶瑕佸瓨鍌ㄧ紪鎺掞紝浠ｄ环鏄崲鑺傜偣鍗充涪銆?HOST_PATH="${HOST_PATH:-/data/kubespoke}"

# 鏈夌粓绔墠浜や簰寮忚闂紱curl | bash 杩欑绠￠亾鎵ц stdin 涓嶆槸缁堢锛屽彧鑳介潬鐜鍙橀噺浼犲€?if [ -t 0 ] && [ -z "${INGRESS_HOST}" ]; then
  echo "Server 瀵瑰鏆撮湶鏂瑰紡锛?
  echo "  1) NodePort锛堥粯璁わ紝闆嗙兢鑺傜偣绔彛鐩存帴璁块棶锛?
  echo "  2) Ingress锛堝綋鍓嶆敮鎸?nginx-ingress锛岄渶瑕佸凡瑙ｆ瀽鍒伴泦缇ょ殑鍩熷悕锛?
  read -r -p "閫夋嫨 [1]: " choice
  if [ "${choice}" = "2" ]; then
    read -r -p "杈撳叆鍩熷悕: " INGRESS_HOST
    while [ -z "${INGRESS_HOST}" ]; do
      echo "鍩熷悕涓嶈兘涓虹┖锛屽惁鍒?Ingress 瑙勫垯鏃犳晥銆?
      read -r -p "杈撳叆鍩熷悕: " INGRESS_HOST
    done
  fi
fi

# 缁欎簡 INGRESS_HOST 灏遍粯璁よ蛋 ClusterIP + Ingress锛屽惁鍒欓粯璁?NodePort
SERVICE_TYPE="${SERVICE_TYPE:-$( [ -n "${INGRESS_HOST}" ] && echo ClusterIP || echo NodePort )}"
NODE_PORT="${NODE_PORT:-30080}"

# TLS 鍙 Ingress 鏈夋剰涔夛紱娌′粠鐜鍙橀噺缁欏€兼椂锛岀粓绔噷闂竴鍙ワ紝绠￠亾鎵ц涓€寰嬩笉鍚敤
ASKED_TLS=""
if [ -z "${INGRESS_TLS:-}" ] && [ -n "${INGRESS_HOST}" ] && [ -t 0 ]; then
  read -r -p "鏄惁涓?${INGRESS_HOST} 鍚敤 TLS锛坔ttps锛夛紵[y/N]: " tls_answer
  INGRESS_TLS="$( case "${tls_answer}" in y|Y|yes|YES|true|1) echo true ;; *) echo false ;; esac )"
  ASKED_TLS=true
fi
case "$(printf '%s' "${INGRESS_TLS:-}" | tr '[:upper:]' '[:lower:]')" in
  y|yes|1|on|true) INGRESS_TLS=true ;;
  *) INGRESS_TLS=false ;;
esac
INGRESS_TLS_SECRET="${INGRESS_TLS_SECRET:-kubespoke-server-tls}"
if [ "${INGRESS_TLS}" = true ] && [ -n "${ASKED_TLS}" ]; then
  echo "璇佷功鏉ユ簮锛?
  echo "  1) cert-manager 鑷姩绛惧彂锛堥泦缇ら噷宸茶 cert-manager锛孖ngress 涓婁細鍔?issuer 娉ㄨВ锛?
  echo "  2) 宸叉湁 TLS Secret锛堣嚜宸?kubectl create secret tls 濉繘涓嬮潰鐨勫悕瀛楋級"
  read -r -p "閫夋嫨 [2]: " tls_source
  if [ "${tls_source}" = "1" ]; then
    echo "  1) ClusterIssuer锛堥泦缇ょ骇锛屾渶甯歌锛?
    echo "  2) Issuer锛堜粎褰撳墠鍛藉悕绌洪棿锛?
    read -r -p "Issuer 绫诲瀷 [1]: " issuer_kind
    if [ "${issuer_kind}" = "2" ]; then
      read -r -p "Issuer 鍚嶇О: " issuer_name
      CERT_MANAGER_NS_ISSUER="${issuer_name}"
    else
      read -r -p "ClusterIssuer 鍚嶇О [letsencrypt-prod]: " issuer_name
      CERT_MANAGER_ISSUER="${issuer_name:-letsencrypt-prod}"
    fi
  else
    read -r -p "TLS 璇佷功 Secret 鍚嶇О [${INGRESS_TLS_SECRET}]: " tls_secret
    INGRESS_TLS_SECRET="${tls_secret:-${INGRESS_TLS_SECRET}}"
  fi
fi

# cert-manager 鍙娉ㄨВ锛氭病鏈夊畠锛宻pec.tls.secretName 鎸囧悜鐨?Secret 姘歌繙涓嶄細琚啓鍏ワ紝
# nginx 浼氶€€鍥炶嚜绛剧殑 fake certificate锛宧ttps 鎻℃墜鐩存帴澶辫触銆?CM_ANNOTATION_KEY=""
if [ -n "${CERT_MANAGER_ISSUER:-}" ]; then
  CM_ANNOTATION_KEY="cert-manager.io/cluster-issuer"
elif [ -n "${CERT_MANAGER_NS_ISSUER:-}" ]; then
  CM_ANNOTATION_KEY="cert-manager.io/issuer"
fi
INGRESS_CM_ANNOTATION=""
if [ -n "${CM_ANNOTATION_KEY}" ]; then
  CM_ANNOTATION_VALUE="${CERT_MANAGER_ISSUER:-${CERT_MANAGER_NS_ISSUER}}"
  INGRESS_CM_ANNOTATION="
    ${CM_ANNOTATION_KEY}: ${CM_ANNOTATION_VALUE}"
fi

INGRESS_TLS_BLOCK=""
if [ "${INGRESS_TLS}" = true ]; then
  INGRESS_TLS_BLOCK="
  tls:
    - hosts:
        - ${INGRESS_HOST}
      secretName: ${INGRESS_TLS_SECRET}"
fi
SCHEME="$( [ "${INGRESS_TLS}" = true ] && echo https || echo http )"

NODE_PORT_LINE=""
if [ "${SERVICE_TYPE}" = "NodePort" ]; then
  NODE_PORT_LINE="nodePort: ${NODE_PORT}"
fi

kubectl apply -f - <<EOF
apiVersion: v1
kind: Namespace
metadata:
  name: ${NAMESPACE}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: kubespoke-server
  namespace: ${NAMESPACE}
  labels:
    app: kubespoke-server
spec:
  replicas: 1
  # RollingUpdate 浼氬厛璧锋柊 pod锛屼袱涓?pod 鎶㈠悓涓€涓?hostPath 鐩綍鍐欏悓涓€涓簱锛?  # Recreate 鍏堟妸鏃?pod 鍋滃共鍑€銆?  strategy:
    type: Recreate
  selector:
    matchLabels:
      app: kubespoke-server
  template:
    metadata:
      labels:
        app: kubespoke-server
    spec:
      containers:
        - name: kubespoke-server
          image: ${IMAGE}
          ports:
            - containerPort: 80
          volumeMounts:
            - name: app-data
              mountPath: /app/App_Data
      volumes:
        - name: app-data
          hostPath:
            path: ${HOST_PATH}
            type: DirectoryOrCreate
---
apiVersion: v1
kind: Service
metadata:
  name: kubespoke-server
  namespace: ${NAMESPACE}
spec:
  type: ${SERVICE_TYPE}
  selector:
    app: kubespoke-server
  ports:
    - port: 80
      targetPort: 80
      ${NODE_PORT_LINE}
EOF

if [ -n "${INGRESS_HOST}" ]; then
  echo "鍒涘缓 Ingress锛坕ngressClassName: ${INGRESS_CLASS}${INGRESS_TLS_BLOCK:+, TLS Secret: ${INGRESS_TLS_SECRET}}${INGRESS_CM_ANNOTATION:+, ${CM_ANNOTATION_KEY}: ${CM_ANNOTATION_VALUE}}锛? ${INGRESS_HOST} ..."
  kubectl apply -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: kubespoke-server
  namespace: ${NAMESPACE}
  annotations:
    # Agent 鐨?Pod 鏃ュ織璧?WebSocket锛?pod-log锛夛紝nginx 闇€瑕侀€忎紶 Upgrade 澶?    nginx.ingress.kubernetes.io/proxy-http-version: "1.1"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"${INGRESS_CM_ANNOTATION}
spec:
  ingressClassName: ${INGRESS_CLASS}
${INGRESS_TLS_BLOCK}
  rules:
    - host: ${INGRESS_HOST}
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: kubespoke-server
                port:
                  number: 80
EOF
fi

echo "绛夊緟 Server 灏辩华..."
kubectl -n "${NAMESPACE}" rollout status deployment/kubespoke-server --timeout=180s

NODE_IP=$(kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="ExternalIP")].address}{"\n"}{.status.addresses[?(@.type=="InternalIP")].address}{"\n"}{end}' | grep -v '^$' | head -1)
echo ""
echo "KubeSpoke Server 宸查儴缃层€?
if [ -n "${INGRESS_HOST}" ]; then
  echo "鎺у埗鍙板湴鍧€:  ${SCHEME}://${INGRESS_HOST}/"
  echo "鎺ュ叆闆嗙兢:    curl \"${SCHEME}://${INGRESS_HOST}/api/Agent/Install?name=<闆嗙兢鍚?\" | kubectl apply -f -"
  if [ "${INGRESS_TLS}" = true ]; then
    if [ -n "${CM_ANNOTATION_KEY}" ]; then
      echo "鎻愮ず:        璇佷功鐢?${CM_ANNOTATION_KEY}=${CM_ANNOTATION_VALUE} 鑷姩绛惧彂锛屽啓鍏?Secret ${NAMESPACE}/${INGRESS_TLS_SECRET}锛?
      echo "             绛惧彂瑕佺瓑鍑犲崄绉掞紝娌′笅鏉ュ氨鏌ワ細kubectl -n ${NAMESPACE} describe certificate kubespoke-server"
    else
      echo "鎻愮ず:        璇佷功闇€鍏堟斁杩?Secret ${NAMESPACE}/${INGRESS_TLS_SECRET}锛?
      echo "             kubectl -n ${NAMESPACE} create secret tls ${INGRESS_TLS_SECRET} --cert=fullchain.pem --key=privkey.pem"
      echo "             璇佷功娌″氨缁墠 https 浼氭彙鎵嬪け璐ワ紙nginx 浼氶€€鍥炶嚜绛剧殑 fake certificate锛夈€?
    fi
    echo "             鍩熷悕瑕佽В鏋愬埌 ${INGRESS_CLASS} ingress 鐨勫叆鍙ｅ湴鍧€銆?
  else
    echo "鎻愮ず:        鍩熷悕闇€瑙ｆ瀽鍒?${INGRESS_CLASS} ingress 鐨勫叆鍙ｅ湴鍧€锛涜鏀?https 鍙甫 INGRESS_TLS=true 閲嶈窇锛圫ecret 鍚嶇敤 INGRESS_TLS_SECRET 鎸囧畾锛?
  fi
elif [ "${SERVICE_TYPE}" = "NodePort" ]; then
  echo "鎺у埗鍙板湴鍧€:  http://${NODE_IP:-<鑺傜偣IP>}:${NODE_PORT}/"
  echo "鎺ュ叆闆嗙兢:    curl \"http://${NODE_IP:-<鑺傜偣IP>}:${NODE_PORT}/api/Agent/Install?name=<闆嗙兢鍚?\" | kubectl apply -f -"
else
  echo "閫氳繃 Service ${NAMESPACE}/kubespoke-server (type=${SERVICE_TYPE}) 璁块棶銆?
fi
